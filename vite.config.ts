// 使用 Vite 自带的 TSX 转换，不增加非必要 React 插件。
import { defineConfig } from 'vite';
// 开发与生产共享文件接口，保证 CLI 外部写入立即可读。
import { api } from './server.ts';
// 不自动打开浏览器，遵守只在用户要求时进行浏览器操作的约定。
export default defineConfig({ plugins: [{ name: 'local-markdown', configureServer(server) { server.middlewares.use((request, response, next) => { void api(request, response).then(handled => { if (!handled) next(); }).catch(next); }); } }] });
