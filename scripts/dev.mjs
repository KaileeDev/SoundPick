import { spawn } from 'node:child_process';
import { createSourceProxy } from './source-proxy.mjs';
const proxy = createSourceProxy();
proxy.on('error', error => { if (error.code === 'EADDRINUSE') console.warn('音源代理端口 8788 已占用，将使用已有服务。'); else { console.error(error.message); process.exitCode = 1; } });
proxy.listen(8788, '127.0.0.1', () => console.log('音源预览代理已启动（仅本机）'));
const expo = spawn('npm', ['--prefix', 'mobile', 'run', 'web', '--', '--port', '8081'], { stdio: 'inherit' });
const close = () => { expo.kill('SIGTERM'); proxy.close(); };
process.on('SIGINT', close); process.on('SIGTERM', close);
expo.on('exit', code => { proxy.close(); process.exitCode = code || 0; });
