import ComingSoonDoc from '@/components/docs/ComingSoonDoc';
import { BRAND_NAME } from "@optimus/brand";

export default function GettingStartedPage() {
  return (
    <ComingSoonDoc
      title="Quick Start"
      description={`This section will help you quickly get started with ${BRAND_NAME}, including installation, configuration and basic usage`}
    />
  );
}
