import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

const JSON_INDENT = 2;

export interface AgentTool {
  name: string;
  description: string;
  inputSchema: z.ZodObject;
  run: (input: unknown) => Promise<unknown>;
}

interface ToolDefinition<Shape extends z.ZodRawShape> {
  name: string;
  description: string;
  input: Shape;
  run: (input: z.infer<z.ZodObject<Shape>>) => unknown;
}

export const defineTool = <Shape extends z.ZodRawShape>({ name, description, input, run }: ToolDefinition<Shape>): AgentTool => {
  const inputSchema = z.object(input);
  return { name, description, inputSchema, run: (rawInput) => Promise.resolve(inputSchema.parse(rawInput)).then(run) };
};

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const answer = (data: unknown): CallToolResult => ({
  content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, JSON_INDENT) }],
});

const refusal = (message: string): CallToolResult => ({ content: [{ type: 'text', text: message }], isError: true });

export interface ToolServerOptions {
  name: string;
  version: string;
  tools: AgentTool[];
  health?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
  onToolError?: (tool: string, message: string) => Promise<void>;
  onShutdown?: () => Promise<void>;
}

const heartbeatTool = ({ tools, health }: ToolServerOptions): AgentTool =>
  defineTool({
    name: '__health',
    description: 'Heartbeat of this server and what it is connected to.',
    input: {},
    run: async () => ({ ok: true, tools: tools.length + 1, ...(await health?.()) }),
  });

export const createToolServer = (options: ToolServerOptions): McpServer => {
  const server = new McpServer({ name: options.name, version: options.version });

  const call = async ({ name, run }: AgentTool, input: unknown): Promise<CallToolResult> => {
    try {
      return answer(await run(input));
    } catch (error) {
      const message = messageOf(error);
      await options.onToolError?.(name, message);
      return refusal(`Tool '${name}' failed: ${message}`);
    }
  };

  for (const tool of [...options.tools, heartbeatTool(options)]) {
    const { name, description, inputSchema } = tool;
    const takesInput = Object.keys(inputSchema.shape).length > 0;
    if (takesInput) server.registerTool(name, { description, inputSchema }, (input) => call(tool, input));
    else server.registerTool(name, { description }, () => call(tool, {}));
  }
  return server;
};

export const serveTools = async (options: ToolServerOptions): Promise<void> => {
  const stop = (): void => {
    void Promise.resolve(options.onShutdown?.()).finally(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  await createToolServer(options).connect(new StdioServerTransport());
};
