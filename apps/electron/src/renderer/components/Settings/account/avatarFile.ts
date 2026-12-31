import { BYTES_PER_KB } from '@shared/constants/units';

const AVATAR_MAX_BYTES = 500_000;

export const AVATAR_MAX_KB = Math.round(AVATAR_MAX_BYTES / BYTES_PER_KB);
export const AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

export const avatarFileProblem = ({ type, size }: Pick<File, 'type' | 'size'>): 'invalidFileType' | 'fileTooLarge' | null => {
  if (!AVATAR_MIME_TYPES.includes(type)) return 'invalidFileType';
  return size > AVATAR_MAX_BYTES ? 'fileTooLarge' : null;
};

export const fileToBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read'));
    reader.onload = () => {
      const { result } = reader;
      if (typeof result === 'string') resolve(result.slice(result.indexOf(',') + 1));
      else reject(new Error('Unexpected reader result'));
    };
    reader.readAsDataURL(file);
  });
