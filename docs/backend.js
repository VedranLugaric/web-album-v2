import config from './config.js';
import * as server from './backend-server.js?v=21886ede';
import * as supabase from './backend-supabase.js?v=21886ede';

export default config.url ? supabase : server;
