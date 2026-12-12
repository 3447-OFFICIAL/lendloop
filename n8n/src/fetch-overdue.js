// Signed GET for the overdue list. Convex works out "today" in UTC.
return [{ json: lendloopRequest($env.CONVEX_SITE_URL, $env.LENDLOOP_INBOUND_SECRET, 'GET', '/n8n/overdue-loans') }];
