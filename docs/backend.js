import config from './config.js';
import * as server from './backend-server.js?v=b1db2992';
import * as supabase from './backend-supabase.js?v=b1db2992';

export default config.url ? supabase : server;
