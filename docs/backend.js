import config from './config.js';
import * as server from './backend-server.js?v=5ecbbd54';
import * as supabase from './backend-supabase.js?v=5ecbbd54';

export default config.url ? supabase : server;
