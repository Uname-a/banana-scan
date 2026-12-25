// SPDX-License-Identifier: AGPL-3.0-only

/** A binary min-heap of (index, key). */
export class MinHeap {
  private ids: number[] = []
  private keys: number[] = []
  get size() {
    return this.ids.length
  }
  push(id: number, k: number) {
    const ids = this.ids
    const keys = this.keys
    let i = ids.length
    ids.push(id)
    keys.push(k)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (keys[p] <= k) break
      ids[i] = ids[p]
      keys[i] = keys[p]
      i = p
    }
    ids[i] = id
    keys[i] = k
  }
  pop(): [number, number] {
    const ids = this.ids
    const keys = this.keys
    const top: [number, number] = [ids[0], keys[0]]
    const lastId = ids.pop()!
    const lastK = keys.pop()!
    if (ids.length > 0) {
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        if (l >= ids.length) break
        const r = l + 1
        const c = r < ids.length && keys[r] < keys[l] ? r : l
        if (keys[c] >= lastK) break
        ids[i] = ids[c]
        keys[i] = keys[c]
        i = c
      }
      ids[i] = lastId
      keys[i] = lastK
    }
    return top
  }
}
