import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

interface ModalShellProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  open,
  onOpenChange,
  title,
  description,
  maxWidthClass = 'max-w-md',
  children
}) => {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[9990] bg-black/65 backdrop-blur-[3px]" />
        <Dialog.Content
          className={`fixed left-1/2 top-1/2 z-[9991] w-[calc(100vw-24px)] ${maxWidthClass} -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[#2f3340] bg-[#14161c] p-5 text-[#eceef4] shadow-2xl focus:outline-none`}
        >
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Dialog.Title className="text-sm font-semibold tracking-tight text-white">{title}</Dialog.Title>
              {description && (
                <Dialog.Description className="mt-1 text-xs leading-relaxed text-[#8b90a0]">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#8b90a0] transition hover:bg-[#232631] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
