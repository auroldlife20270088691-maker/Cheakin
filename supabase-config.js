(function () {
  "use strict";

  var SUPABASE_URL = "https://rnvieoicfnjrxnbmmdoq.supabase.co";
  var SUPABASE_PUBLISHABLE_KEY = "sb_publishable_NhcWvv576b5u6YAtofwVJw_7qj41cwh";

  window.APP_SUPABASE_CONFIG = {
    url: SUPABASE_URL,
    publishableKey: SUPABASE_PUBLISHABLE_KEY
  };

  window.isSupabaseConfigured = function () {
    return (
      Boolean(SUPABASE_URL) &&
      Boolean(SUPABASE_PUBLISHABLE_KEY) &&
      SUPABASE_PUBLISHABLE_KEY !== "YOUR_PUBLISHABLE_KEY" &&
      typeof window.supabase !== "undefined"
    );
  };

  var cachedClient = null;
  window.getSupabaseClient = function () {
    if (cachedClient) return cachedClient;
    if (!window.isSupabaseConfigured()) return null;

    cachedClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    return cachedClient;
  };
})();