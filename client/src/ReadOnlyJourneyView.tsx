import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from './api'

export default function ReadOnlyJourneyView() {
  const { journeyId = '' } = useParams()
  const navigate = useNavigate()
  const [journey, setJourney] = useState<any>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api.get('/recipient/journey', { params: { journeyId, readOnly: true } })
      .then(({ data }) => setJourney(data))
      .catch((err: any) => setError(err.response?.data?.message || 'This memory could not be opened.'))
  }, [journeyId])

  async function resume() {
    await api.post(`/recipient/journeys/${journeyId}/resume`)
    navigate(`/recipient?journeyId=${journeyId}`)
  }

  if (error) return <main className="read-only-page"><p>{error}</p></main>
  return <main className="read-only-page">
    <div className="read-only-banner"><b>A sweet memory ❤️</b><span>You can look, but nothing changes.</span></div>
    <h1>{journey?.journey?.title || 'A beautiful journey'}</h1>
    <section className="read-only-chapters">{(journey?.stages || []).map((stage: any, index: number) => <article key={stage._id}><span>{String(index + 1).padStart(2, '0')}</span><div><h2>{stage.title}</h2><p>{stage.subtitle || ''}</p></div></article>)}</section>
    <button className="gold-button" type="button" onClick={() => void resume()}>Resume for new moments</button>
  </main>
}
