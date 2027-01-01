import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createToolServer, defineTool, type ToolServerOptions } from '../server.js';

const greet = defineTool({
  name: 'test.greet',
  description: 'Greets.',
  input: { person: z.string(), times: z.number().default(1) },
  run: ({ person, times }) => ({ greeting: `hello ${person}`.repeat(times) }),
});

const explode = defineTool({
  name: 'test.explode',
  description: 'Fails.',
  input: {},
  run: () => {
    throw new Error('boom');
  },
});

const connect = async (options: Partial<ToolServerOptions> = {}): Promise<Client> => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createToolServer({ name: 'test', version: '1.0.0', tools: [greet, explode], ...options }).connect(serverSide);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(clientSide);
  return client;
};

describe('createToolServer', () => {
  it('lists every tool with its input schema, plus the heartbeat', async () => {
    const { tools } = await (await connect()).listTools();

    expect(tools.map(({ name }) => name)).toEqual(['test.greet', 'test.explode', '__health']);
    expect(tools[0]?.inputSchema.properties).toHaveProperty('person');
  });

  it('answers with the result as JSON and fills in the default values', async () => {
    const result = await (await connect()).callTool({ name: 'test.greet', arguments: { person: 'Ada' } });

    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify({ greeting: 'hello Ada' }, null, 2) }]);
  });

  it('refuses a call without a required field', async () => {
    const result = await (await connect()).callTool({ name: 'test.greet', arguments: {} });

    expect(result.isError).toBe(true);
  });

  it('turns a failure into an error answer and reports it', async () => {
    const onToolError = vi.fn().mockResolvedValue(undefined);
    const result = await (await connect({ onToolError })).callTool({ name: 'test.explode' });

    expect(result).toMatchObject({ isError: true, content: [{ text: "Tool 'test.explode' failed: boom" }] });
    expect(onToolError).toHaveBeenCalledWith('test.explode', 'boom');
  });

  it('adds the health of the server to the heartbeat', async () => {
    const client = await connect({ health: () => ({ baseUrl: 'http://app' }) });
    const { content } = await client.callTool({ name: '__health' });

    expect(JSON.parse((content as { text: string }[])[0]?.text ?? '')).toEqual({ ok: true, tools: 3, baseUrl: 'http://app' });
  });
});
