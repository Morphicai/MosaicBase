"use client";
import { Button, Card } from "@optimus/design-system";
import { useAdminLanguage } from "../lib/i18n/client";
export default function ErrorPage({ reset }: { reset: () => void }) {
    const { t } = useAdminLanguage();
    return (
        <main className="mx-auto max-w-xl px-5 py-20">
            <Card className="p-8">
                <h1 className="text-2xl font-bold">{t("error.offline.title")}</h1>
                <p className="mt-3 text-sm text-muted-foreground">
                    {t("error.offline.hint")}
                </p>
                <Button onClick={reset} className="mt-6">
                    {t("error.offline.retry")}
                </Button>
            </Card>
        </main>
    );
}
