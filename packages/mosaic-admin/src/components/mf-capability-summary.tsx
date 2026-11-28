import { Badge } from "@/components/ui/badge";

export function MfCapabilitySummary({ id, description, targets, major }: {
    id: string; description: string; targets: string[]; major: number;
}) {
    return <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
            <code className="min-w-0 break-all text-xs font-medium">{id}</code>
            <Badge variant="outline">v{major}</Badge>
            {targets.map(target => <Badge key={target} variant="secondary">{target === "browser" ? "Browser" : "Node"}</Badge>)}
        </div>
        <p className="break-words text-sm leading-relaxed text-muted-foreground">{description}</p>
    </div>;
}
