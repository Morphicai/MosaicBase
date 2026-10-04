"use client";
import { Button, Card } from "@optimus/design-system";
export default function ErrorPage({ reset }: { reset: () => void }) {
    return (
        <main className="mx-auto max-w-xl px-5 py-20">
            <Card className="p-8">
                <h1 className="text-2xl font-bold">暂时无法连接工作空间</h1>
                <p className="mt-3 text-sm text-muted-foreground">
                    请稍后重试。如果持续出现，请检查平台服务状态。
                </p>
                <Button onClick={reset} className="mt-6">
                    重试
                </Button>
            </Card>
        </main>
    );
}
