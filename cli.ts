// CLI 不启动服务；每条命令都显式指定 Markdown 路径，适合多个 AI 同时操作不同文档。
import { parseArgs } from 'node:util';
// 初始化文件采用排他写入，绝不覆盖现有需求。
import { writeFile } from 'node:fs/promises';
// 文件系统层复用页面的原子写入与锁。
import { load, mutate } from './store.ts';
// 读取默认只暴露已生效内容，提案需要显式读取。
import { readView, serialize, type Document, type Operation, type Patch } from './src/document.ts';
// 无参数展示具体用法，避免 AI 猜测参数。
const help = `用法：pnpm cli <命令> --file <Markdown路径> [参数]
init       --title 文档名                     创建文件和根节点
read       [--id N001] [--proposals]           读取正式内容或指定分支
update     --id N001 --title 标题 --content 正文 --note 备注 [--propose]
add        --parent N001 --title 标题 [--content 正文] [--note 备注] [--after N002] [--propose]
delete     --id N001 [--propose]               删除节点及全部后代
apply      --id N001                          接受当前节点提案
reject     --id N001                          拒绝当前节点提案

update/add 也可用 --data '{"title":"标题","content":"正文","note":"备注"}' 传 JSON。
省略的字段不修改；空字符串可清空正文或备注；emoji 直接写在 title 开头。
没有 --propose 时直接生效。read --proposals 额外包含待审提案。
文件格式：编号章节 + 正文 + 独立一行 **备注** + 文末导图 JSON。`;
// 使用标准库解析参数，不为简单 CLI 引入框架。
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { file: { type: 'string' }, id: { type: 'string' }, parent: { type: 'string' }, after: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' }, note: { type: 'string' }, data: { type: 'string' }, propose: { type: 'boolean' }, proposals: { type: 'boolean' }, help: { type: 'boolean' } } });
  const command = positionals[0]; if (!command || values.help) { console.log(help); return; }
  if (positionals.length !== 1 || !values.file) throw new Error('每条命令必须指定 --file，且只能有一个命令');
  if (command === 'init') {
    if (!values.title) throw new Error('init 需要 --title');
    const doc: Document = { title: values.title, nodes: [{ id: 'N001', title: values.title, content: '', note: '' }], tree: { id: 'N001', children: [] }, nextId: 2, proposals: {} };
    await writeFile(values.file, serialize(doc), { flag: 'wx' }); console.log(JSON.stringify({ file: values.file, id: 'N001' })); return;
  }
  if (command === 'read') { const { doc } = await load(values.file); console.log(JSON.stringify({ ...readView(doc, values.id), ...(values.proposals ? { proposals: doc.proposals } : {}) }, null, 2)); return; }
  const changes: Patch = values.data ? JSON.parse(values.data) : {}; // 支持完整多行正文的 JSON 输入。
  for (const key of ['title', 'content', 'note'] as const) if (values[key] !== undefined) changes[key] = values[key];
  let operation: Operation; // 在触碰磁盘前拒绝未知命令和缺失编号。
  if (command === 'add') operation = { type: 'add', parent: values.parent ?? null, after: values.after, changes, propose: values.propose };
  else {
    if (!values.id) throw new Error(`${command} 需要 --id`);
    if (command === 'update') operation = { type: 'update', id: values.id, changes, propose: values.propose };
    else if (command === 'delete') operation = { type: 'delete', id: values.id, propose: values.propose };
    else if (command === 'apply' || command === 'reject') operation = { type: command, id: values.id };
    else throw new Error(`未知命令：${command}`);
  }
  const result = await mutate(values.file, operation); console.log(JSON.stringify({ file: result.file, id: result.id, revision: result.revision }));
}
// 失败使用非零退出码；不把原始需求正文输出到错误日志。
main().catch(error => { console.error(error instanceof Error ? error.message : '命令执行失败'); process.exitCode = 1; });
