import { randomBytes } from 'crypto';

const BYTES_PER_CHARACTER = 0.75;
const ENTITY_ID_LENGTH = 21;
const SESSION_ID_LENGTH = 40;
const SHORT_ID_LENGTH = 16;
const SUFFIX_LENGTH = 7;

export const generateId = (length = ENTITY_ID_LENGTH): string =>
  randomBytes(Math.ceil(length * BYTES_PER_CHARACTER))
    .toString('base64url')
    .slice(0, length);

export const generateSessionId = (): string => generateId(SESSION_ID_LENGTH);

export const generateEntityId = (): string => generateId(ENTITY_ID_LENGTH);

export const generateShortId = (): string => generateId(SHORT_ID_LENGTH);

export const generateIdSuffix = (): string => generateId(SUFFIX_LENGTH);
