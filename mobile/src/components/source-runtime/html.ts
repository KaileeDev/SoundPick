import { SOURCE_RUNTIME_JS } from '../../lib/source-runtime/generated';
export const runtimeHTML = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"></head><body><script>${SOURCE_RUNTIME_JS.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;

// The opaque iframe prevents app-storage access. Its worker keeps a looping script
// off the UI thread, so the app can time out and destroy the entire runtime.
export const webRuntimeHTML = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"></head><body><script>
const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(SOURCE_RUNTIME_JS).replace(/<\/script/gi, '<\\/script')}], {type: 'text/javascript'})));
worker.onmessage = event => parent.postMessage(event.data, '*');
worker.onerror = () => parent.postMessage({kind:'fatal',error:'音源运行环境启动失败'}, '*');
addEventListener('message', event => { if (event.source === parent) worker.postMessage(event.data); });
addEventListener('pagehide', () => worker.terminate());
</script></body></html>`;
