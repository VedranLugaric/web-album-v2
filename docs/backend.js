import config from './config.js';
import * as server from './backend-server.js?v=6eae3f15';
import * as supabase from './backend-supabase.js?v=6eae3f15';

export default config.url ? supabase : server;
