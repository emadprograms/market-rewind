/** The main settings button at the bottom of the sidebar, and the menu it opens. */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Sidebar } from '../../src/components/Sidebar';
import { useWorkspaceStore } from '../../src/store/useWorkspaceStore';

describe('main settings', () => {
  const setLayoutMode = vi.fn();
  const renderSidebar = () => render(
    <Sidebar
      dbStatus="ok"
      isDbLoaded
      selectedDate="2026-12-17"
      setSelectedDate={vi.fn()}
      isSessionStarted
      onEndSession={vi.fn()}
      layoutMode="2v"
      setLayoutMode={setLayoutMode}
    />
  );

  beforeEach(() => {
    setLayoutMode.mockClear();
    useWorkspaceStore.setState({ pauseAtLevels: true, showYesterdayLevels: true });
  });

  it('stands in place of the GitHub link, with the menu closed', () => {
    const { container } = renderSidebar();
    expect(container.querySelector('a[href*="github.com"]')).toBeNull();
    expect(screen.getByTestId('main-settings-button')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('main-settings-menu')).toBeNull();
    expect(screen.queryByTitle('Layout 2V')).toBeNull();
  });

  it('switches pause at levels and yesterday\'s levels', () => {
    renderSidebar();
    fireEvent.click(screen.getByTestId('main-settings-button'));

    fireEvent.click(screen.getByTestId('toggle-pause-at-levels'));
    expect(useWorkspaceStore.getState().pauseAtLevels).toBe(false);
    expect(screen.getByTestId('toggle-pause-at-levels')).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(screen.getByTestId('toggle-yesterday-levels'));
    expect(useWorkspaceStore.getState().showYesterdayLevels).toBe(false);
    fireEvent.click(screen.getByTestId('toggle-yesterday-levels'));
    expect(useWorkspaceStore.getState().showYesterdayLevels).toBe(true);
  });

  it('picks the chart layout', () => {
    renderSidebar();
    fireEvent.click(screen.getByTestId('main-settings-button'));
    expect(screen.getByTitle('Layout 2V')).toHaveClass('active');
    fireEvent.click(screen.getByTitle('Layout 4'));
    expect(setLayoutMode).toHaveBeenCalledWith('4');
  });

  it('closes on the button or a press elsewhere, not on a press inside', () => {
    renderSidebar();
    const button = screen.getByTestId('main-settings-button');
    fireEvent.click(button);
    fireEvent.mouseDown(screen.getByTestId('toggle-yesterday-levels'));
    expect(screen.getByTestId('main-settings-menu')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('main-settings-menu')).toBeNull();

    fireEvent.click(button);
    fireEvent.mouseDown(button);
    fireEvent.click(button);
    expect(screen.queryByTestId('main-settings-menu')).toBeNull();
  });
});
