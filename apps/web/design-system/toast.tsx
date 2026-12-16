import * as React from 'react';

import { motion } from 'framer-motion';

interface Props {
  children: React.ReactNode;
}

export function Toast({ children }: Props) {
  return (
    <motion.div
      className="fixed bottom-[calc(2.5rem+var(--app-tab-bar-height,0px))] flex items-center justify-between rounded bg-text px-3 py-2 text-button text-white"
      initial={{ y: 90 }}
      animate={{ y: 0 }}
      exit={{ y: 90 }}
      transition={{ duration: 0.1, ease: 'easeInOut' }}
    >
      {children}
    </motion.div>
  );
}
