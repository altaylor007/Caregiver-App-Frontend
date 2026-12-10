import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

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
    // Manually verify that an auth header was provided (Supabase gateway enforces JWT validity)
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
      return jsonResponse({ error: 'Forbidden: only admins and managers can create caregivers' }, 403);
    }

    const { email, firstName, lastName, password } = await req.json();
    if (!email) {
      return jsonResponse({ error: 'email is required' }, 400);
    }
    const fullName = [firstName, lastName].filter(Boolean).join(' ');

    // 1. Create the user in the auth.users table
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email: email,
      password: password || 'Agnes2026',
      email_confirm: true,
      user_metadata: { full_name: fullName, first_name: firstName, last_name: lastName },
    });

    if (authError) {
      throw authError;
    }

    const userId = authData.user.id;

    // 2. Update the user profile in the public.users table (trigger inserts it shortly after)
    // Add a retry loop because the database trigger might take a few milliseconds to insert the row
    let profileUpdated = false;
    let lastError = null;

    for (let attempts = 0; attempts < 20; attempts++) {
      const { data: updatedData, error: profileError } = await supabaseAdmin
        .from('users')
        .update({
          full_name: fullName,
          first_name: firstName || null,
          last_name: lastName || null,
          role: 'caregiver',
          is_caregiver: true,
          requires_password_change: true,
        })
        .eq('id', userId)
        .select();

      if (!profileError && updatedData && updatedData.length > 0) {
        profileUpdated = true;
        break;
      }

      lastError = profileError || new Error("Row not found yet");
      await wait(500); // Wait 500ms before retrying
    }

    if (!profileUpdated) {
      throw lastError || new Error("Failed to update user profile after multiple attempts.");
    }

    return new Response(
      JSON.stringify({ success: true, user: authData.user }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );

  } catch (error: any) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});
