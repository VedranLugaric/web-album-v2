import config from './config.js';
import * as server from './backend-server.js?v=bb4996f8';
import * as supabase from './backend-supabase.js?v=bb4996f8';

export default config.url ? supabase : server;
