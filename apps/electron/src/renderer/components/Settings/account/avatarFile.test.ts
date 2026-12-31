import { describe, expect, it } from 'vitest';
import { avatarFileProblem, fileToBase64 } from './avatarFile';

describe('avatarFileProblem', () => {
  it.each([
    ['accepts an image at the limit', 'image/png', 500_000, null],
    ['refuses a file over the limit', 'image/png', 500_001, 'fileTooLarge'],
    ['refuses another kind of file before looking at its size', 'image/svg+xml', 500_001, 'invalidFileType'],
  ])('%s', (_case, type, size, problem) => {
    expect(avatarFileProblem({ type, size })).toBe(problem);
  });
});

describe('fileToBase64', () => {
  it('returns the content without the data url header', async () => {
    expect(await fileToBase64(new File(['abc'], 'a.png', { type: 'image/png' }))).toBe('YWJj');
  });
});
