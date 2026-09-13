import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 构建产物直接落到 ../public/admin——partner-service 的 main.ts 已经用
// useStaticAssets(join(__dirname, "..", "public")) 托管这个目录,不需要
// 额外的静态资源服务。base 用相对路径,因为这个页面永远是从
// http://localhost:8089/admin/ 这个子路径打开(embedUrl 就是这么登记的)。
export default defineConfig({
    plugins: [react()],
    base: "./",
    build: {
        outDir: "../public/admin",
        emptyOutDir: true,
        // @optimus/permission 是 CJS(tsc 产物,给 NestJS 用),且经 file: 依赖
        // 软链到 root 之外。Vite 默认只对 /node_modules/ 里的东西做 commonjs
        // 转换,软链解析后的真实路径不在其中,于是 rollup 报
        // 「"matches" is not exported」——包本身没问题,是没被转换。
        // 覆盖 include 时必须保留 /node_modules/,否则其余 CJS 依赖一起坏
        commonjsOptions: {
            include: [/node_modules/, /packages[\\/]permission/],
        },
    },
    // dev 模式的预构建走另一条路,也要显式点名
    optimizeDeps: {
        include: ["@optimus/permission"],
    },
    server: {
        port: 5191,
    },
});
