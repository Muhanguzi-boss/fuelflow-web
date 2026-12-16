import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useToast } from '../components/Toast';
import { errorMessage } from './api';

/** Mutation with toast feedback, an inline error for forms, and a cache refresh on success. */
export function useApiMutation<T>(fn: (v: T) => Promise<unknown>, success: string, onDone?: () => void) {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (v: T) => {
      setError(null);
      return fn(v);
    },
    onSuccess: () => {
      toast.success(success);
      void qc.invalidateQueries();
      onDone?.();
    },
    onError: (e) => {
      setError(errorMessage(e));
      toast.error(errorMessage(e));
    },
  });
  return { m, error };
}
