import { ManagementAccess } from '../../lib/auth/ManagementAccess';
import { createFileRoute, Outlet } from '@tanstack/react-router';
import styles from '../../components/master-data/Directory.module.css';

export const Route = createFileRoute('/_protected/master-data')({
  component: MasterDataLayout,
});

function MasterDataLayout() {
  return (
    <ManagementAccess>
      <div className={styles.directoryPage}>
        <Outlet />
      </div>
    </ManagementAccess>
  );
}
