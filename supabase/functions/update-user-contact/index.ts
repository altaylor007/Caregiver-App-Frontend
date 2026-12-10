import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

// Set CORS headers so the browser can make requests to this function
const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const jsonResponse = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status,
    });

serve(async (req) => {
    // Handle CORS preflight request
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders });
    }

    try {
        // Manually verify JWT so CORS OPTIONS requests don't fail at the gateway
        const authHeader = req.headers.get('Authorization');
        if (!authHeader) {
            throw new Error('Missing Authorization header');
        }

        // Initialize Supabase admin client with service role key to bypass RLS
        const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
        const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
        const supabaseServiceKey = secretKeys['default'] ?? '';
        if (!supabaseServiceKey) {
            throw new Error('Server configuration error: secret key missing');
        }

        const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
            auth: { autoRefreshToken: false, persistSession: false },
        });

        const jwt = authHeader.replace('Bearer ', '');
        const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(jwt);
        if (userError || !userData?.user) {
            return jsonResponse({ error: 'Unauthorized' }, 401);
        }

        const { data: caller, error: callerError } = await supabaseAdmin
            .from('users')
            .select('role, status')
            .eq('id', userData.user.id)
            .single();
        if (callerError || !caller || caller.status !== 'active' || !['admin', 'manager'].includes(caller.role)) {
            return jsonResponse({ error: 'Forbidden: only admins and managers can update contact details' }, 403);
        }

        const { userId, email, phone, password } = await req.json();
        if (!userId) {
            return jsonResponse({ error: 'userId is required' }, 400);
        }

        const { data: target, error: targetError } = await supabaseAdmin
            .from('users')
            .select('role')
            .eq('id', userId)
            .single();
        if (targetError || !target) {
            return jsonResponse({ error: 'User not found' }, 404);
        }
        if (target.role === 'admin' && caller.role !== 'admin') {
            return jsonResponse({ error: 'Forbidden: only an admin can change an admin account' }, 403);
        }

        // Prepare auth update payload
        const authUpdatePayload: any = {};
        if (password !== undefined && password !== null) authUpdatePayload.password = password;
        if (email) authUpdatePayload.email = email;
        if (phone) authUpdatePayload.phone = phone;

        // 1. Update the user email, phone, password in auth.users
        if (Object.keys(authUpdatePayload).length > 0) {
            const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(userId, authUpdatePayload);

            if (authError) {
                throw authError;
            }
        }

        // 2. Update their email and phone in public.users, and set requires_password_change
        const usersUpdatePayload: any = { requires_password_change: true };
        if (email) usersUpdatePayload.email = email;
        if (phone) usersUpdatePayload.phone = phone;

        const { error: profileError } = await supabaseAdmin
            .from('users')
            .update(usersUpdatePayload)
            .eq('id', userId);

        if (profileError) {
            throw profileError;
        }

        return new Response(
            JSON.stringify({ success: true }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
        );

    } catch (error) {
        return new Response(
            JSON.stringify({ error: error.message }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        );
    }
});
