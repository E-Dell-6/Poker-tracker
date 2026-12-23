import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CardSearchBar } from '../src/components/CardSearchBar';

const setup = () => {
  const onSearch = vi.fn();
  render(<CardSearchBar holeCards="" board="" onSearch={onSearch} />);
  return { onSearch, user: userEvent.setup() };
};
const button = (name) => screen.getByRole('button', { name });

describe('CardSearchBar', () => {
  it('searches typed hole cards and board on Enter', async () => {
    const { onSearch, user } = setup();
    await user.type(screen.getByLabelText('Hole cards'), 'ats');
    expect(screen.getByText('A (any suit) + T♠')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Board'), 'a72{Enter}');
    expect(onSearch).toHaveBeenCalledWith({ holeCards: 'ats', board: 'a72' });
  });

  it('does not search text it cannot read', async () => {
    const { onSearch, user } = setup();
    await user.type(screen.getByLabelText('Hole cards'), 'zz{Enter}');
    expect(onSearch).not.toHaveBeenCalled();
    expect(button('Search')).toBeDisabled();
  });

  it('offers the suited reading of ATs', async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText('Hole cards'), 'ats');
    await user.click(button('Use AT suited instead'));
    expect(screen.getByLabelText('Hole cards')).toHaveValue('AT suited');
  });

  it('picks a starting hand from the table', async () => {
    const { onSearch, user } = setup();
    await user.click(button('Pick hole cards'));
    await user.click(button('ATs'));
    expect(button('ATs')).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Search' }));
    expect(onSearch).toHaveBeenCalledWith({ holeCards: 'AT suited', board: '' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('mixes any-suit and exact cards, and blocks cards used in the other box', async () => {
    const { user } = setup();
    await user.click(button('Pick hole cards'));
    await user.click(button('ace of any suit'));
    await user.click(button('ten of spades'));
    await user.click(button('Close'));
    expect(screen.getByLabelText('Hole cards')).toHaveValue('ATs');
    await user.click(button('Pick board cards'));
    expect(button('ten of spades')).toBeDisabled();
    expect(screen.queryByRole('group', { name: 'Starting hands' })).not.toBeInTheDocument();
  });
});
