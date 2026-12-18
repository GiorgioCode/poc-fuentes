import {defineConfig} from '@playwright/test';
export default defineConfig({
  globalSetup:'./tests/session.js',
  testDir:'tests/browser', timeout:30000, workers:1,
  use:{storageState:'artifacts/session.json',baseURL:'http://127.0.0.1:8765', headless:true, viewport:{width:1440,height:960},
    launchOptions:{...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}},
  webServer:[
    {cwd:'service',command:'python3 -m uvicorn backend.app:app --host 127.0.0.1 --port 8001',
      url:'http://127.0.0.1:8001/api/health',reuseExistingServer:true},
    {command:'npm run start -- -H 127.0.0.1 -p 8765',
      url:'http://127.0.0.1:8765/login',reuseExistingServer:false},
  ],
  outputDir:'artifacts/playwright', reporter:'list',
});
