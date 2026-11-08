import type { ReactNode } from "react";

export const metadata = { title: "活动中心 · Optimus" };

/**
 * 活动落地页的独立形态:与拆分前 zone-activity 一致——不挂站铬(页头页脚),
 * 自带浅底样式;根布局已提供 <html>/<body>,这里只补本页的外观容器。
 */
export default function ActivityLayout({ children }: { children: ReactNode }) {
    return (
        <div style={{ margin: 0, fontFamily: "system-ui, 'PingFang SC', sans-serif", background: "#F6F8FA", color: "#1F2937", minHeight: "100vh" }}>
            {children}
        </div>
    );
}
