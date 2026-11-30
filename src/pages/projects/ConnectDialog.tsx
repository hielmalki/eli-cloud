import { useNavigate } from 'react-router-dom'
import { PublishDialog } from './PublishDialog'

/** "Bring an app": das Publish-Fenster über Home, noch ohne App. */
export function ConnectDialog() {
  const navigate = useNavigate()

  return <PublishDialog onClose={() => navigate('/projects')} />
}
