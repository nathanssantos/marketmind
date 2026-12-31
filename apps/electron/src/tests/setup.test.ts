import { describe, expect, it } from 'vitest';

describe('Test Setup', () => {
  it('should have access to testing library matchers', () => {
    const element = document.createElement('div');
    element.textContent = 'Hello World';
    expect(element).toHaveTextContent('Hello World');
  });
});
