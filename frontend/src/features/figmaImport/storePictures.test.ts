import { AssetManager, UploadError } from '@/editor/engine/assets'
import { ApiError } from '@/lib/api'
import { createBlankDocument } from '@/lib/document'
import { storePictures, storingProblem } from './storePictures'

const slowDown = () => new ApiError({ status: 429, code: 'throttled', message: 'Slow down.', retryAfter: 60 })
const pictures = (count: number) => {
  const blank = createBlankDocument(100, 100)
  return { ...blank, pages: [{ ...blank.pages[0], objects: Array.from({ length: count }, (_, i) => ({ type: 'image', id: String(i), src: `data:image/png;base64,${btoa(String(i))}` })) }] }
}

describe('storePictures', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('waits as long as the server asks, then sends only the pictures that are left', async () => {
    let room = 3
    const uploadAsset = vi.fn(async () => {
      if (room-- <= 0) throw slowDown()
      return { id: 'a', url: '/media/a.png', thumbUrl: '', name: 'a', kind: 'image' as const, width: 1, height: 1 }
    })
    const done = storePictures(new AssetManager({ uploadAsset, resolveSrc: async (src) => src }), pictures(5))
    await vi.advanceTimersByTimeAsync(59_000)
    expect(uploadAsset).toHaveBeenCalledTimes(5)
    room = 3
    await vi.advanceTimersByTimeAsync(2_000)
    expect(uploadAsset).toHaveBeenCalledTimes(7)
    expect((await done).pages[0].objects.map((o) => o.src)).toEqual(Array(5).fill('/media/a.png'))
  })

  it('stops at any other error', async () => {
    const uploadAsset = vi.fn(async () => {
      throw new ApiError({ status: 413, code: 'quota_exceeded', message: 'No space left.' })
    })
    await expect(storePictures(new AssetManager({ uploadAsset, resolveSrc: async (src) => src }), pictures(1))).rejects.toThrow('No space left.')
    expect(uploadAsset).toHaveBeenCalledTimes(1)
  })

  it('tells a picture that is too large from the other problems', () => {
    expect(storingProblem(new UploadError('…'))).toContain('larger than 25 MB')
    expect(storingProblem(new ApiError({ status: 413, code: 'quota_exceeded', message: 'No space left.' }))).toBe('No space left.')
  })
})
