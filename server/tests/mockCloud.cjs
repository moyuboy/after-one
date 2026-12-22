'use strict';

/** 仅用于测试与本地演示的 CloudBase 内存替身：接口形状对齐生产实际用到的调用。 */
class MockCollection {
  constructor(db, name) {
    this.db = db;
    this.name = name;
  }

  doc(id) {
    const db = this.db;
    const name = this.name;
    return {
      async get() {
        const doc = db.docs.get(`${name}/${id}`);
        return { data: doc ? [JSON.parse(JSON.stringify(doc))] : [] };
      },
      async set(value) {
        db.docs.set(`${name}/${id}`, { ...JSON.parse(JSON.stringify(value)), _id: id });
        return { updated: 1 };
      },
    };
  }

  where(condition) {
    const db = this.db;
    const name = this.name;
    return {
      async update(patch) {
        let updated = 0;
        for (const [key, doc] of db.docs.entries()) {
          if (!key.startsWith(`${name}/`)) continue;
          const matches = Object.entries(condition).every(([field, value]) => doc[field] === value);
          if (!matches) continue;
          db.docs.set(key, { ...doc, ...JSON.parse(JSON.stringify(patch)), _id: doc._id });
          updated += 1;
        }
        return { updated };
      },
    };
  }
}

class MockDatabase {
  constructor() {
    this.docs = new Map();
    this.collections = new Set();
  }
  collection(name) {
    this.collections.add(name);
    return new MockCollection(this, name);
  }
  async createCollection(name) {
    this.collections.add(name);
    return { ok: true };
  }
}

class MockCloud {
  constructor() {
    this.db = new MockDatabase();
    this.files = new Map();
    this.uploadSeq = 0;
    this.failNextUploads = 0;
    this.failNextDeletes = 0;
    this.failNextUrl = false;
  }

  database() {
    return this.db;
  }

  async uploadFile({ cloudPath, fileContent }) {
    if (this.failNextUploads > 0) {
      this.failNextUploads -= 1;
      throw new Error('mock upload failed');
    }
    this.uploadSeq += 1;
    const fileID = `cloud://mock/${cloudPath}?v=${this.uploadSeq}`;
    this.files.set(fileID, Buffer.from(fileContent));
    return { fileID };
  }

  async deleteFile({ fileList }) {
    if (this.failNextDeletes > 0) {
      this.failNextDeletes -= 1;
      return { fileList: fileList.map((fileID) => ({ fileID, code: 'MOCK_FAIL' })) };
    }
    return {
      fileList: fileList.map((fileID) => {
        const existed = this.files.delete(fileID);
        return existed ? { fileID, code: 'SUCCESS' } : { fileID, code: 'STORAGE_FILE_NONEXIST' };
      }),
    };
  }

  async getTempFileURL({ fileList }) {
    const normalized = fileList.map((item) => (typeof item === 'string' ? item : item.fileID));
    if (this.failNextUrl) return { fileList: normalized.map((fileID) => ({ fileID, code: 'MOCK_FAIL' })) };
    return {
      fileList: normalized.map((fileID) => ({
        fileID,
        code: this.files.has(fileID) ? 'SUCCESS' : 'STORAGE_FILE_NONEXIST',
        tempFileURL: this.files.has(fileID) ? `https://mock.files.invalid/${encodeURIComponent(fileID)}?sig=test` : undefined,
      })),
    };
  }
}

module.exports = { MockCloud, MockDatabase };
