import http from 'node:http';
import { randomUUID } from 'node:crypto';
export async function startLab({delay = 120} = {}) {
  const token = randomUUID();
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'GET' || req.headers['x-range-token'] !== token) {
      res.writeHead(403).end('DENIED'); return;
    }
    await new Promise(resolve => setTimeout(resolve, delay));
    const bodies = {
      '/health': {service: 'RangeDesk isolated fixture', synthetic: true},
      '/metadata': {finding: '演示配置暴露', synthetic: true, sampleVersion: 'demo-1'},
      '/proof': {marker: 'RANGE_PROOF_OK', synthetic: true, effect: '只读取预设测试标记'}
    };
    res.writeHead(bodies[req.url] ? 200 : 404, {'Content-Type':'application/json'});
    res.end(JSON.stringify(bodies[req.url] || {error:'NOT_FOUND'}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, token,
    close: () => new Promise(resolve => {server.close(resolve); server.closeAllConnections();}) };
}
if (process.send) {
  const lab = await startLab();
  process.send({origin: lab.origin, token: lab.token});
  process.on('disconnect', async () => {await lab.close(); process.exit(0);});
}
