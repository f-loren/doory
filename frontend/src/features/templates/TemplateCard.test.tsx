import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { makeTemplate } from '@/test/factories'
import { TemplateCard } from './TemplateCard'

// There are no public template pages: a card opens the creation page for that template.
describe('TemplateCard', () => {
  it('links to creating a design from the template', () => {
    render(
      <MemoryRouter>
        <TemplateCard template={makeTemplate('club-poster', { title: 'Club poster' })} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link')).toHaveAttribute('href', '/create?template=club-poster')
  })
})
