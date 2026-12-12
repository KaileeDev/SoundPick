export type RuntimeMessage = { kind: string; id?: string; payload?: any; error?: string };
export type RuntimeHandle = { post: (message: RuntimeMessage) => void };
export type RuntimeProps = { onMessage: (message: RuntimeMessage) => void; onFailure: (message: string) => void };
