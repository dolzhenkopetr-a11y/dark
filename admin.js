'use strict';
// Console helpers to change the live backend URL / status without editing code.
// Usage:
//   node admin.js set-url https://xxx.trycloudflare.com
//   node admin.js maintenance "Сайт на тех работах. IP: https://xxx.trycloudflare.com"
//   node admin.js online
//   node admin.js status
//
// Tip: you can also do this from the in-site admin panel (gear icon) while the server is running.
const { readConfig, writeConfig } = require('./server/config');

const cmd = process.argv[2];
const arg = process.argv[3];

switch (cmd) {
  case 'set-url': {
    if (!arg) {
      console.error('Usage: node admin.js set-url <https://....trycloudflare.com>');
      process.exit(1);
    }
    const cfg = readConfig();
    cfg.wsUrl = arg.replace(/\/+$/, ''); // strip trailing slash
    cfg.status = 'online';
    writeConfig(cfg);
    console.log('✅ Backend URL set to: ' + cfg.wsUrl);
    console.log('   New visitors and already-connected clients will switch to it automatically.');
    break;
  }
  case 'maintenance': {
    const cfg = readConfig();
    cfg.status = 'maintenance';
    if (arg) cfg.message = arg;
    writeConfig(cfg);
    console.log('🚧 Status: maintenance');
    console.log('   Message: ' + cfg.message);
    break;
  }
  case 'online': {
    const cfg = readConfig();
    cfg.status = 'online';
    writeConfig(cfg);
    console.log('✅ Status: online');
    break;
  }
  case 'status':
  default: {
    console.log(JSON.stringify(readConfig(), null, 2));
  }
}
