import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'jsr:@supabase/supabase-js@2'

const twilioAccountSid = Deno.env.get('TWILIO_ACCOUNT_SID')
const twilioPhoneNumber = Deno.env.get('TWILIO_PHONE_NUMBER')
const twilioApiKeySid = Deno.env.get('TWILIO_API_KEY_SID')
const twilioApiKeySecret = Deno.env.get('TWILIO_API_KEY_SECRET')

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const jsonResponse = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status,
    })

const getSecretKey = (): string => {
    try {
        const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
        return (keys['default'] ?? '') as string
    } catch {
        return ''
    }
}

// Internal callers: database triggers and cron jobs.
const isInternalCaller = (req: Request, secretKey: string): boolean => {
    const apiKey = req.headers.get('apikey') ?? ''
    if (secretKey && apiKey === secretKey) return true
    // TRANSITION ONLY: legacy service_role JWT sent as Bearer. Remove after triggers and cron use the apikey header.
    const legacyJwt = Deno.env.get('SERVICE_ROLE_JWT') ?? ''
    const auth = req.headers.get('Authorization') ?? ''
    if (legacyJwt && auth === `Bearer ${legacyJwt}`) return true
    return false
}

serve(async (req) => {
    // Handle CORS preflight
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    if (!twilioAccountSid || !twilioPhoneNumber || !twilioApiKeySid || !twilioApiKeySecret) {
        return new Response(JSON.stringify({ error: "Twilio credentials missing" }), {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
    }

    const secretKey = getSecretKey()
    if (!secretKey) {
        return jsonResponse({ error: 'Server configuration error: secret key missing' }, 500)
    }

    const supabaseClient = createClient(Deno.env.get('SUPABASE_URL') ?? '', secretKey, {
        auth: { persistSession: false, autoRefreshToken: false }
    })

    const internal = isInternalCaller(req, secretKey)
    let callerRole: string | null = null
    if (!internal) {
        const jwt = (req.headers.get('Authorization') ?? '').replace('Bearer ', '')
        if (!jwt) {
            return jsonResponse({ error: 'Unauthorized' }, 401)
        }
        const { data: userData, error: userError } = await supabaseClient.auth.getUser(jwt)
        if (userError || !userData?.user) {
            return jsonResponse({ error: 'Unauthorized' }, 401)
        }
        const { data: caller, error: callerError } = await supabaseClient
            .from('users')
            .select('role, status')
            .eq('id', userData.user.id)
            .single()
        if (callerError || !caller || caller.status !== 'active') {
            return jsonResponse({ error: 'Forbidden' }, 403)
        }
        callerRole = caller.role
    }

    try {
        // Accept either { userId, messageBody } OR { to, messageBody } for direct number sends
        const { userId, to, messageBody } = await req.json()

        if (!messageBody) {
            return new Response(JSON.stringify({ error: "messageBody is required" }), {
                status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            })
        }

        if (to && !internal && !['admin', 'manager'].includes(callerRole ?? '')) {
            return jsonResponse({ error: 'Forbidden: only admins and managers can text a phone number directly' }, 403)
        }

        let targetPhone: string

        if (to) {
            // Direct send to a raw phone number — no user lookup needed
            targetPhone = to
        } else if (userId) {
            // Legacy: look up phone number from user profile
            const { data: user, error: userError } = await supabaseClient
                .from('users')
                .select('phone, sms_enabled')
                .eq('id', userId)
                .single()

            if (userError || !user) {
                console.error("User query error:", userError, "for userId:", userId)
                return new Response(JSON.stringify({ error: userError ? userError.message : "User not found", details: userError, userId }), {
                    status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                })
            }
            if (!user.sms_enabled) {
                return new Response(JSON.stringify({ message: "User has SMS disabled" }), {
                    status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                })
            }
            if (!user.phone) {
                return new Response(JSON.stringify({ error: "User has no phone number" }), {
                    status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                })
            }
            targetPhone = user.phone
        } else {
            return new Response(JSON.stringify({ error: "Either userId or to is required" }), {
                status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            })
        }

        // Send via Twilio
        const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${twilioAccountSid}/Messages.json`

        const body = new URLSearchParams({
            To: targetPhone,
            From: twilioPhoneNumber!,
            Body: messageBody
        })

        const twilioResponse = await fetch(twilioUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Authorization': 'Basic ' + btoa(`${twilioApiKeySid}:${twilioApiKeySecret}`)
            },
            body: body.toString()
        })

        const twilioData = await twilioResponse.json()

        if (!twilioResponse.ok) {
            console.error("Twilio Error:", twilioData)
            // Return 200 with an error field so the Supabase client can read the body
            return new Response(JSON.stringify({ error: twilioData.message || "Twilio failed to send SMS", twilioCode: twilioData.code }), {
                headers: { ...corsHeaders, "Content-Type": "application/json" },
                status: 200,
            })
        }

        // Log the outbound message
        await supabaseClient.from('sms_logs').insert({
            user_id: userId || null,
            phone_number: targetPhone,
            direction: 'outbound',
            message_body: messageBody,
            status: 'sent',
            provider_id: twilioData.sid
        })

        return new Response(JSON.stringify({ success: true, sid: twilioData.sid }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
            status: 200,
        })

    } catch (error) {
        console.error("Error in send-sms:", error)
        // Return 200 with error field so client can read the actual message
        return new Response(JSON.stringify({ error: (error as Error).message }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
            status: 200,
        })
    }
})
