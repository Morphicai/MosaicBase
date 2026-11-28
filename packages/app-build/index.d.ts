import type { AppDefinition, ApplicationDeclaration } from "@mosaic-base/app-runtime";
export function buildApplication(options: { root: string; definition: AppDefinition }):
  Promise<{ directory: string; declaration: ApplicationDeclaration }>;
