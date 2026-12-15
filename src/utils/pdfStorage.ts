const DB_NAME = 'smart_reader_pdf_store';
const STORE_NAME = 'pdfs';
const DB_VERSION = 1;

function openPdfDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB unavailable'));
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'filePath' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open PDF store'));
  });
}

export interface StoredPdfRecord {
  filePath: string;
  fileName: string;
  fileSize: number;
  bytes: ArrayBuffer;
  updatedAt: number;
}

export async function savePdfBytesToDb(
  filePath: string,
  fileName: string,
  fileSize: number,
  bytes: Uint8Array
): Promise<void> {
  if (!filePath || !bytes || bytes.byteLength === 0) return;
  try {
    const db = await openPdfDb();
    const copy = bytes.slice().buffer;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        filePath,
        fileName,
        fileSize,
        bytes: copy,
        updatedAt: Date.now()
      } satisfies StoredPdfRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Graceful no-op if IndexedDB is blocked in private mode
  }
}

export async function loadPdfBytesFromDb(
  filePath: string
): Promise<{ bytes: Uint8Array; fileName: string; fileSize: number } | null> {
  try {
    const db = await openPdfDb();
    const record = await new Promise<StoredPdfRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(filePath);
      req.onsuccess = () => resolve(req.result as StoredPdfRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record || !record.bytes) return null;
    const raw: unknown = record.bytes;
    let uint8: Uint8Array | null = null;
    if (raw instanceof ArrayBuffer) {
      uint8 = new Uint8Array(raw);
    } else if (ArrayBuffer.isView(raw)) {
      uint8 = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    }
    if (!uint8 || uint8.byteLength === 0) return null;
    return {
      bytes: uint8,
      fileName: record.fileName,
      fileSize: record.fileSize || uint8.byteLength
    };
  } catch {
    return null;
  }
}

export async function deletePdfBytesFromDb(filePath: string): Promise<void> {
  try {
    const db = await openPdfDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(filePath);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}
