import type { FirebaseError } from 'firebase/app';
import { ErrorRule } from './error-rules';

export const byMessageIncludes = (substr: string, kind: ErrorRule['kind']): ErrorRule => ({
  kind,
  test: (e) =>
    typeof (e as any)?.message === 'string' &&
    (e as any).message.toLowerCase().includes(substr.toLowerCase()),
});

export const byFirebaseCode = (code: string, kind: ErrorRule['kind'], msg?: string): ErrorRule => ({
  kind,
  test: (e) => !!(e as FirebaseError)?.code && (e as FirebaseError).code === code,
  toMessage: msg ? () => msg : undefined,
});

export const byRegex = (re: RegExp, kind: ErrorRule['kind']): ErrorRule => ({
  kind,
  test: (e) => typeof (e as any)?.message === 'string' && re.test((e as any).message),
});
