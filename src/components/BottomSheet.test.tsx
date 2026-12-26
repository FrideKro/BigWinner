import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BottomSheet } from './BottomSheet';

afterEach(() => {
  cleanup();
});

describe('BottomSheet', () => {
  it('open=false 时不渲染任何内容', () => {
    const { container } = render(
      <BottomSheet open={false} onClose={vi.fn()} title="测试抽屉" titleId="sheet-title">
        <div>内容</div>
      </BottomSheet>,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('打开时渲染标题与内容，点击关闭按钮或按 Escape 触发 onClose', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();

    render(
      <BottomSheet open onClose={onClose} title="测试抽屉" titleId="sheet-title">
        <div>抽屉主体</div>
      </BottomSheet>,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('测试抽屉')).toBeInTheDocument();
    expect(screen.getByText('抽屉主体')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '关闭弹窗' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('顶部把手下滑超过阈值时触发 onClose', () => {
    const onClose = vi.fn();
    render(
      <BottomSheet open onClose={onClose} title="手势抽屉" titleId="gesture-sheet-title">
        <div>主体内容</div>
      </BottomSheet>,
    );

    const header = screen.getByText('手势抽屉').closest('.touch-none');
    expect(header).not.toBeNull();

    fireEvent.pointerDown(header!, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(header!, { clientY: 220, pointerId: 1 });
    fireEvent.pointerUp(header!, { clientY: 220, pointerId: 1 });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('dismissible=false 时点击遮罩、按 Escape 与下滑均不触发 onClose', () => {
    const onClose = vi.fn();
    render(
      <BottomSheet
        open
        dismissible={false}
        hideCloseButton
        onClose={onClose}
        title="一次性密码"
        titleId="locked-sheet-title"
      >
        <div>请复制</div>
      </BottomSheet>,
    );

    const dialog = screen.getByRole('dialog');
    const backdrop = dialog.previousElementSibling;
    expect(backdrop).not.toBeNull();

    fireEvent.click(backdrop!);
    fireEvent.keyDown(document, { key: 'Escape' });

    const header = screen.getByText('一次性密码').parentElement?.parentElement?.parentElement;
    if (header) {
      fireEvent.pointerDown(header, { clientY: 100, pointerId: 1 });
      fireEvent.pointerMove(header, { clientY: 260, pointerId: 1 });
      fireEvent.pointerUp(header, { clientY: 260, pointerId: 1 });
    }

    expect(onClose).not.toHaveBeenCalled();
  });
});
