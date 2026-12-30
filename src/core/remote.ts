export interface RemoteFile { path: string; sig: string; mtime: string }
export interface Listing { files: RemoteFile[]; dirs: string[] }

/** The file changed underneath us; the next sync will pick it up. */
export class ChangedError extends Error {}

/** A place notes can be synced to. Paths use "/" and are relative to the notes folder. */
export interface Remote {
  list(): Promise<Listing>;
  read(path: string): Promise<Uint8Array | null>;
  /** `expect` is the signature we last saw, or null when the file must not exist yet. Returns the new signature. */
  write(path: string, data: Uint8Array, expect: string | null): Promise<string>;
  remove(path: string, expect?: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  /** Must only remove an empty folder. */
  rmdir(path: string): Promise<void>;
}
