import { useCloudAccount } from '@/hooks/useCloudAccount';
import { personalPgnWritesBlocked } from '@/lib/repertoire/personalPgnAccess';

/** Local access and remote authentication have different prerequisites. */
export function usePersonalPgnAccess() {
  const cloud = useCloudAccount();
  return {
    ready: cloud.sessionReady,
    canManage: !personalPgnWritesBlocked(cloud),
    locked: personalPgnWritesBlocked(cloud),
  };
}
