import type { ApplicationDeclaration, Target } from "./protocol";
export type { ApplicationDeclaration, ApplicationEntry, MfRelease, MfTargetIndex, Target } from "./protocol";

export interface SdkDefinition {
  name: string;
  /** Package directory relative to app root; defaults to the application package. */
  packageDir?: string;
  exports: Record<string, { source: string; major: number; targets: readonly Target[]; description: string; usage: string }>;
}
export type AppDefinition = Omit<ApplicationDeclaration, "manifestVersion" | "mfReleases"> & {
  sdkPackages?: SdkDefinition[];
};
export function defineApp<T extends AppDefinition>(definition: T): T;

/** Structural subset of the context supplied by Shell at runtime. */
export interface SdkContext {
  appId: string;
  target: Target;
  signal: AbortSignal;
  http?: { get<T = unknown>(path: string): Promise<T>; post<T = unknown>(path: string, body?: unknown): Promise<T> };
  options?: unknown;
}
export function defineSdk<T extends object, C = SdkContext>(factory: (context: C) => T | Promise<T>): (context: C) => T | Promise<T>;
export function defineSdk<T extends Record<string, (context: any, ...args: any[]) => any>>(
  methods: T & ThisType<void>,
): (context: Parameters<T[keyof T]>[0]) => {
  [K in keyof T]: T[K] extends (context: any, ...args: infer A) => infer R ? (...args: A) => R : never;
};
