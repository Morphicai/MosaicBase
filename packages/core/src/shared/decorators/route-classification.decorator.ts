import { SetMetadata } from "@nestjs/common";

export type AnonymousMode = "external" | "internal";
export type RouteClassification = "admin" | "client" | "service" | "external-anonymous" | "internal-anonymous";

export const ROUTE_CLASSIFICATION_KEY = "route_classification";
export const ANONYMOUS_MODE_KEY = "anonymous_mode";

export const setRouteClassification = (classification: RouteClassification) =>
    SetMetadata(ROUTE_CLASSIFICATION_KEY, classification);
