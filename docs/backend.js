import config from './config.js';
import * as server from './backend-server.js?v=b3643453';
import * as supabase from './backend-supabase.js?v=b3643453';

export default config.url ? supabase : server;
