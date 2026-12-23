import type { createStaticClient, staticSchemaApi } from "@documentdrivendx/arras-ui/static";

export type ArrasClient = ReturnType<typeof createStaticClient>;
export type SchemaApi = ReturnType<typeof staticSchemaApi>;
