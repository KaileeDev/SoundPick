/**
 * @name 原生接口验证
 * @description 验证文件导入、加密、网络桥与初始化；不提供商业音频
 * @version 1.0.0
 * @author 音心乐测试
 */
const { on, send, request, utils } = globalThis.lx;
if (utils.crypto.md5('abc') !== '900150983cd24fb0d6963f7d28e17f72') throw new Error('MD5 不匹配');
if (utils.buffer.bufToString(utils.buffer.from('5rWL6K+V', 'base64')) !== '测试') throw new Error('UTF-8 不匹配');
on('request', async () => 'https://example.com/test.wav');
request('https://search.kuwo.cn/r.s?client=kt&all=test&pn=0&rn=1&ft=music&encoding=utf8&rformat=json&mobi=1', {}, (error, response) => {
  if (error) throw error;
  if (response.statusCode !== 200 || !response.body.abslist) throw new Error('HTTP/JSON 网络桥不匹配');
  send('inited', { sources: { kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] } } });
});
