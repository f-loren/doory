import { afterEach, describe, expect, it } from 'vitest'
import type { BrandKit } from '@/types/api'
import { brandText, setBrandText } from './brandText'

const kit = (colors: string[]): BrandKit => ({
  id: 'k',
  name: 'Club',
  is_default: true,
  colors: colors.map((hex, i) => ({ id: String(i), name: hex, hex })),
  fonts: [{ role: 'heading', family: 'Jost' }],
  logos: [],
  created_at: '',
  updated_at: '',
})
const plain = (color: string) => ({ type: 'solid' as const, color })

describe('brandText', () => {
  afterEach(() => setBrandText(null))

  it('changes nothing without a brand kit', () => {
    expect(brandText('heading', plain('#ffffff'))).toEqual({})
  })

  it('takes the role’s font and the brand colour that reads best on the page', () => {
    setBrandText(kit(['#f5f0e6', '#777777', '#1d1d1b']))
    expect(brandText('heading', plain('#ffffff'))).toEqual({ fontFamily: '"Jost", sans-serif', fill: '#1d1d1b' })
    expect(brandText('heading', plain('#111111'))).toEqual({ fontFamily: '"Jost", sans-serif', fill: '#f5f0e6' })
  })

  it('keeps the preset’s own font and colour where the kit has none that work', () => {
    setBrandText(kit(['#ffd60a']))
    expect(brandText('body', plain('#1111111a'))).toEqual({})
    expect(brandText('body', plain('#ffffff'))).toEqual({})
    expect(brandText('heading', { type: 'image', src: 'x', fit: 'cover' })).toEqual({ fontFamily: '"Jost", sans-serif' })
  })
})
