import Link from "next/link";
import { Button } from "@optimus/design-system";
export default function NotFound() {
    return (
        <div className="px-5 py-20 text-center">
            <h1 className="text-3xl font-bold">页面不存在</h1>
            <p className="mt-3 text-muted-foreground">
                这个地址没有对应的页面。
            </p>
            <Button asChild className="mt-6">
                <Link href="/">回到工作台</Link>
            </Button>
        </div>
    );
}
