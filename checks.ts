// 一条可直接运行的自检覆盖格式、审阅、删除、六层上限和文件写入，不引入测试框架。
import assert from 'node:assert/strict';
// 临时目录隔离检查数据，不修改真实演示文档。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
// 使用系统临时目录，不向公开仓库加入生成数据。
import os from 'node:os';
// 跨平台构造自检路径。
import path from 'node:path';
// 纯逻辑和磁盘事务一起检查，避免只有页面能操作。
import { operate, parse, serialize, readView, type Document } from './src/document.ts';
// 服务测试复用真正的 HTTP 入口。
import { createServer } from 'node:http';
// 图片和外部变更检查通过真实文件系统执行。
import { load, mutate, saveImage, loadImage } from './store.ts';
// 请求处理函数由 Vite 和生产服务共享。
import { api } from './server.ts';
// 单一主流程逐项断言，失败即非零退出。
async function check() {
  let doc: Document = { title: '自检需求', nodes: [{ id: 'N001', title: '💬 根节点', content: '中文长正文。\n\n```markdown\n**备注**\n## N999 示例\n```', note: '多段备注\n\n第二段' }], tree: { id: 'N001', children: [] }, proposals: {}, nextId: 2 };
  assert.deepEqual(parse(serialize(doc)), doc); // 代码示例中的标记不变成真实章节或备注。
  let result = operate(doc, { type: 'add', parent: 'N001', changes: { title: '孩子', content: '旧内容' } }); doc = result.doc; const child = result.id;
  doc = operate(doc, { type: 'add', parent: child, changes: { title: '孙子' } }).doc;
  doc = operate(doc, { type: 'update', id: child, changes: { content: '新内容' }, propose: true }).doc;
  doc = operate(doc, { type: 'update', id: 'N001', changes: { title: '根节点提案' }, propose: true }).doc;
  doc = operate(doc, { type: 'apply', id: 'N001' }).doc;
  assert.ok(doc.proposals[child]); assert.equal(doc.nodes.find(node => node.id === child)?.content, '旧内容'); // 接受父修改不会接受孩子。
  doc = operate(doc, { type: 'update', id: child, changes: { content: '人工决定' } }).doc;
  assert.equal(doc.proposals[child], undefined); assert.equal(doc.nodes.find(node => node.id === child)?.content, '人工决定'); // 人工保存即处理当前节点提案。
  result = operate(doc, { type: 'add', parent: 'N001', changes: { title: '待新增' }, propose: true }); doc = result.doc;
  assert.ok(!readView(doc).nodes.some(node => node.id === result.id)); // 默认读取不包含新增提案。
  assert.deepEqual(parse(serialize(doc)), doc); // 待审新增仍能完整往返保存。
  doc = operate(doc, { type: 'reject', id: result.id }).doc; assert.equal(doc.proposals[result.id], undefined);
  result = operate(doc, { type: 'add', parent: 'N001', changes: { title: '新增提案' }, propose: true }); doc = result.doc;
  doc = operate(doc, { type: 'update', id: result.id, changes: { title: '人工接受的新增' } }).doc;
  assert.ok(doc.nodes.some(node => node.id === result.id && node.title === '人工接受的新增'));
  doc = operate(doc, { type: 'delete', id: child, propose: true }).doc;
  doc = operate(doc, { type: 'apply', id: child }).doc; assert.ok(!doc.nodes.some(node => node.id === child || node.id === 'N003')); // 父删除覆盖孩子先前决定。
  let deep = structuredClone(doc); let parent = 'N001'; // 六层结构在临时文档上验证。
  for (let index = 0; index < 5; index++) { const added = operate(deep, { type: 'add', parent, changes: { title: `深度 ${index + 2}` } }); deep = added.doc; parent = added.id; }
  assert.throws(() => operate(deep, { type: 'add', parent, changes: { title: '第七层' } }), /六层/);
  assert.throws(() => operate(doc, { type: 'update', id: 'N001', changes: { content: '**备注**' } }), /保留标记/);
  assert.throws(() => parse(serialize(doc).replace('"nextId":', '"nextId": 0, "invalid":')), /nextId/); // 非法元数据不得静默写回。
  const example = parse(await readFile(new URL('./examples/requirements.md', import.meta.url), 'utf8')); assert.equal(Object.keys(example.proposals).length, 3); // 默认示例可直接打开。
  const directory = await mkdtemp(path.join(os.tmpdir(), 'markdown-mindmap-')); const file = path.join(directory, 'a.md');
  const server = createServer((request, response) => { void api(request, response).then(handled => { if (!handled) { response.writeHead(404); response.end(); } }); });
  try {
    await writeFile(file, serialize(doc)); const first = await load(file);
    await mutate(file, { type: 'update', id: 'N001', changes: { title: '磁盘已更新' } }, first.revision);
    await assert.rejects(mutate(file, { type: 'update', id: 'N001', changes: { title: '旧草稿' } }, first.revision), /文件已被/);
    assert.equal((await load(file)).doc.nodes[0].title, '磁盘已更新'); // 冲突不覆盖外部变更。
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1cAAAAASUVORK5CYII=', 'base64');
    const source = await saveImage(file, 'image/png', image); assert.ok(source.startsWith('a.assets/')); assert.deepEqual((await loadImage(file, source)).bytes, image);
    await assert.rejects(loadImage(file, 'a.md'), /不属于/); // 资源接口不能下载文档本身。
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); const address = server.address(); assert.ok(address && typeof address !== 'string'); const base = `http://127.0.0.1:${address.port}`;
    const response = await fetch(`${base}/api/doc?${new URLSearchParams({ file })}`); assert.equal(response.status, 200); const state = await response.json() as { revision: string };
    const change = await fetch(`${base}/api/operation?${new URLSearchParams({ file })}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: state.revision, operation: { type: 'update', id: 'N001', changes: { content: 'HTTP 保存成功' } } }) }); assert.equal(change.status, 200);
    assert.equal((await load(file)).doc.nodes[0].content, 'HTTP 保存成功');
    const blocked = await fetch(`${base}/api/doc?${new URLSearchParams({ file })}`, { headers: { Origin: 'https://example.com' } }); assert.equal(blocked.status, 400); // 跨站请求不能读取本机文件。
    const imageResponse = await fetch(`${base}/api/image?${new URLSearchParams({ file, src: source })}`); assert.equal(imageResponse.status, 200); assert.equal(imageResponse.headers.get('content-type'), 'image/png');
    console.log('自检通过：Markdown 往返、提案、人工覆盖、分支删除、六层限制、版本冲突、图片与 HTTP 接口');
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true }); }
}
// 所有断言失败保留堆栈用于定位，不把失败包装成成功结果。
check().catch(error => { console.error(error); process.exitCode = 1; });
