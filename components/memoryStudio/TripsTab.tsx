import React, { useMemo, useState } from 'react';
import { MapPin, Calendar, Plus, Trash2, Sparkles, Check, X, Compass, BookOpen } from 'lucide-react';
import type { Chat, StudioMoment, TripRecord } from '../../types';
import { discoverTripsFromAppData } from '../../utils/tripDiscovery';

interface TripsTabProps {
  chats: Chat[];
  trips: TripRecord[];
  dismissedTripKeys: string[];
  studioMoments: StudioMoment[];
  onSaveTrip: (trip: TripRecord) => void;
  onDeleteTrip: (tripId: string) => void;
  onDismissDetected: (sourceKey: string) => void;
  onOpenCuratorForTrip: (trip: TripRecord) => void;
  onWrapUpTrip?: (trip: TripRecord) => void;
}

export const TripsTab: React.FC<TripsTabProps> = ({
  chats,
  trips,
  dismissedTripKeys,
  studioMoments,
  onSaveTrip,
  onDeleteTrip,
  onDismissDetected,
  onOpenCuratorForTrip,
  onWrapUpTrip,
}) => {
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');

  const detectedTrips = useMemo(
    () => discoverTripsFromAppData(chats, trips, dismissedTripKeys),
    [chats, trips, dismissedTripKeys]
  );

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onSaveTrip({
      id: `trip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title: title.trim().slice(0, 80),
      location: location.trim().slice(0, 100) || undefined,
      startDate: date,
      endDate: date,
      chatIds: [],
      momentIds: [],
      notes: notes.trim().slice(0, 200) || undefined,
      source: 'manual',
      createdAt: new Date().toISOString(),
    });
    setTitle('');
    setLocation('');
    setNotes('');
    setCreating(false);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold text-primary">Trips & Outings</h3>
          <p className="text-[11px] text-secondary truncate">Saved records & outings spotted from your chats</p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="px-3 py-1.5 rounded-xl bg-[#00a884] text-white text-[12px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
        >
          <Plus size={14} /> New trip
        </button>
      </div>

      {creating && (
        <form onSubmit={handleCreate} className="rounded-2xl border app-border p-3 space-y-2.5 bg-black/[0.03] dark:bg-white/[0.03]">
          <input
            type="text"
            maxLength={80}
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Trip or outing title..."
            className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary outline-none focus:border-[#00a884]"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              maxLength={100}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location (optional)"
              className="px-3 py-2 rounded-xl border app-border bg-transparent text-[12px] text-primary outline-none focus:border-[#00a884]"
            />
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="px-3 py-2 rounded-xl border app-border bg-transparent text-[12px] text-primary outline-none focus:border-[#00a884]"
            />
          </div>
          <textarea
            rows={2}
            maxLength={200}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Short notes or highlights (optional)"
            className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[12px] text-primary outline-none focus:border-[#00a884] resize-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-3 py-1.5 rounded-xl border app-border text-[12px] text-secondary cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-xl bg-[#00a884] text-white text-[12px] font-semibold cursor-pointer"
            >
              Save trip
            </button>
          </div>
        </form>
      )}

      {/* Saved Trips */}
      {trips.length > 0 ? (
        <div className="space-y-2.5">
          {trips.map((trip) => {
            const count = studioMoments.filter((m) => m.tripId === trip.id).length;
            return (
              <div key={trip.id} className="rounded-2xl border app-border p-3 space-y-2 bg-black/[0.02] dark:bg-white/[0.02]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Compass size={14} className="text-[#00a884] shrink-0" />
                      <h4 className="text-[13px] font-semibold text-primary truncate">{trip.title}</h4>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-secondary mt-0.5">
                      <span className="inline-flex items-center gap-1">
                        <Calendar size={10} /> {trip.startDate}
                      </span>
                      {trip.location && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin size={10} /> {trip.location}
                        </span>
                      )}
                      <span>{count} curated</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteTrip(trip.id)}
                    aria-label={`Delete ${trip.title}`}
                    className="text-secondary hover:text-red-500 p-1 shrink-0 cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {trip.notes && <p className="text-[12px] text-secondary line-clamp-2">{trip.notes}</p>}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onOpenCuratorForTrip(trip)}
                    className="px-3 py-1.5 rounded-xl bg-[#00a884]/12 text-[#008069] dark:text-[#21c063] text-[11px] font-semibold flex items-center gap-1 cursor-pointer hover:bg-[#00a884]/20"
                  >
                    <Sparkles size={12} /> Curate photos
                  </button>
                  {onWrapUpTrip && (
                    <button
                      type="button"
                      onClick={() => onWrapUpTrip(trip)}
                      className="px-3 py-1.5 rounded-xl border app-border text-primary text-[11px] font-semibold flex items-center gap-1 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      <BookOpen size={12} /> Wrap Up Diary
                    </button>
                  )}
                  <span className="text-[10px] text-secondary ml-auto">
                    {trip.source === 'planned' ? 'With Me' : trip.source === 'detected' ? 'From chat' : 'Manual'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed app-border p-4 text-center text-[12px] text-secondary">
          No saved trips yet. Create one manually or confirm any spotted outing below.
        </div>
      )}

      {/* Auto-discovered Draft Trips */}
      {detectedTrips.length > 0 && (
        <div className="space-y-2 pt-2 border-t app-border">
          <h4 className="text-[12px] font-semibold text-secondary uppercase tracking-wide">
            Spotted automatically ({detectedTrips.length})
          </h4>
          {detectedTrips.map((d) => (
            <div
              key={d.sourceKey || d.id}
              className="rounded-xl border app-border px-3 py-2.5 flex items-center gap-2.5 min-w-0"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-semibold text-primary truncate">{d.title}</div>
                <div className="text-[11px] text-secondary truncate">
                  {d.startDate}{d.location ? ` · ${d.location}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSaveTrip(d)}
                aria-label={`Save trip ${d.title}`}
                className="px-2.5 py-1 rounded-lg bg-[#00a884] text-white text-[11px] font-medium flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Check size={12} /> Keep
              </button>
              {d.sourceKey && (
                <button
                  type="button"
                  onClick={() => onDismissDetected(d.sourceKey!)}
                  aria-label={`Dismiss ${d.title}`}
                  className="w-7 h-7 rounded-lg text-secondary hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
