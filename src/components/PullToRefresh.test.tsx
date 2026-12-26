import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PullToRefresh } from './PullToRefresh';

afterEach(() => {
  cleanup();
});

describe('PullToRefresh', () => {
  it('顶部下拉超过阈值松手后触发 onRefresh', async () => {
    const onRefresh = vi.fn(async () => {});
    render(
      <PullToRefresh onRefresh={onRefresh}>
        <div>页面内容</div>
      </PullToRefresh>,
    );

    const root = screen.getByText('页面内容').parentElement!;
    fireEvent.touchStart(root, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchMove(root, { touches: [{ clientX: 100, clientY: 260 }] });
    expect(screen.getByText('松开立即刷新')).toBeInTheDocument();

    fireEvent.touchEnd(root);
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it('先向上滚动再滑回起点不会误触发 onRefresh', () => {
    const onRefresh = vi.fn();
    render(
      <PullToRefresh onRefresh={onRefresh}>
        <div>页面内容</div>
      </PullToRefresh>,
    );

    const root = screen.getByText('页面内容').parentElement!;
    fireEvent.touchStart(root, { touches: [{ clientX: 100, clientY: 200 }] });
    fireEvent.touchMove(root, { touches: [{ clientX: 100, clientY: 150 }] });
    fireEvent.touchMove(root, { touches: [{ clientX: 100, clientY: 360 }] });
    fireEvent.touchEnd(root);

    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('横向滑动不会误触发 onRefresh', () => {
    const onRefresh = vi.fn();
    render(
      <PullToRefresh onRefresh={onRefresh}>
        <div>页面内容</div>
      </PullToRefresh>,
    );

    const root = screen.getByText('页面内容').parentElement!;
    fireEvent.touchStart(root, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchMove(root, { touches: [{ clientX: 180, clientY: 110 }] });
    fireEvent.touchMove(root, { touches: [{ clientX: 180, clientY: 280 }] });
    fireEvent.touchEnd(root);

    expect(onRefresh).not.toHaveBeenCalled();
  });
});
