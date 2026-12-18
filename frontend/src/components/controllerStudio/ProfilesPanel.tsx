/** Save, load and delete controller profiles (stored in the backend's SQLite database). */
import { useCallback, useEffect, useState } from 'react';
import { Save, Trash2 } from 'lucide-react';
import type { ControllerProfile, InputDeviceKind, RatesConfig } from '../../types/drone';
import { deleteControllerProfile, fetchControllerProfiles, saveControllerProfile } from '../../api/client';
import { useApp } from '../../state/AppContext';
import { COLORS, Panel } from '../../lib/ui';

export function ProfilesPanel({ rates, deviceType }: { rates: RatesConfig | null; deviceType: InputDeviceKind }) {
  const { ctrlSettings, setCtrlSettings, setRatesOverride, notify, backend } = useApp();
  const [profiles, setProfiles] = useState<ControllerProfile[]>([]);
  const [profilesOk, setProfilesOk] = useState(true);
  const [profileName, setProfileName] = useState('');

  const loadProfiles = useCallback(() => {
    fetchControllerProfiles()
      .then((p) => {
        setProfiles(p);
        setProfilesOk(true);
      })
      .catch(() => setProfilesOk(false));
  }, []);
  useEffect(() => loadProfiles(), [loadProfiles, backend.online]);

  const saveProfile = async () => {
    if (!rates) return;
    const name = profileName.trim() || `Profile ${profiles.length + 1}`;
    try {
      await saveControllerProfile({
        name,
        device_type: deviceType,
        throttle_mode: ctrlSettings.throttleMode,
        stick_mode: ctrlSettings.stickMode,
        deadzone: Math.min(0.25, ctrlSettings.deadzone),
        rumble_enabled: ctrlSettings.rumbleEnabled,
        rumble_strength: ctrlSettings.rumbleStrength,
        invert_pitch: ctrlSettings.invertPitch,
        invert_roll: ctrlSettings.invertRoll,
        invert_yaw: ctrlSettings.invertYaw,
        rates,
      });
      setProfileName('');
      loadProfiles();
      notify(`Profile “${name}” saved`, 'ok');
    } catch {
      notify('Could not save profile — is the backend running?', 'error');
    }
  };

  const applyProfile = (p: ControllerProfile) => {
    setCtrlSettings({
      throttleMode: p.throttle_mode,
      stickMode: p.stick_mode,
      deadzone: p.deadzone,
      rumbleEnabled: p.rumble_enabled,
      rumbleStrength: p.rumble_strength,
      invertPitch: p.invert_pitch,
      invertRoll: p.invert_roll,
      invertYaw: p.invert_yaw,
    });
    setRatesOverride(p.rates);
    notify(`Loaded “${p.name}”`, 'ok');
  };

  const removeProfile = async (id: string) => {
    try {
      await deleteControllerProfile(id);
      loadProfiles();
    } catch {
      notify('Delete failed', 'error');
    }
  };

  return (
    <Panel title="Saved profiles (SQLite)">
      <div className="flex gap-2">
        <input
          type="text"
          className="min-w-0 flex-1"
          placeholder="Profile name (e.g. “DualSense – Smart Hover”)"
          value={profileName}
          onChange={(e) => setProfileName(e.target.value)}
        />
        <button type="button" className="btn btn-primary" onClick={saveProfile}>
          <Save size={13} />
          Save
        </button>
      </div>
      {!profilesOk && (
        <p className="mt-2 text-[12px] text-[#fbbf24]">
          Profiles are stored by the backend — it isn’t reachable right now.
        </p>
      )}
      <ul className="mt-3 space-y-1.5">
        {profiles.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-2 rounded-lg border px-3 py-2"
            style={{ borderColor: COLORS.line }}
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium text-[#f1f5f9]">{p.name}</div>
              <div className="text-[11px] text-[#64748b]">
                {p.device_type} · mode {p.stick_mode} · {p.throttle_mode.replace('_', ' ')} · dz {p.deadzone.toFixed(2)}
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => applyProfile(p)}>
              Load
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label="Delete profile"
              onClick={() => void removeProfile(p.id)}
            >
              <Trash2 size={12} />
            </button>
          </li>
        ))}
        {profilesOk && profiles.length === 0 && (
          <li className="text-[12px] text-[#64748b]">No profiles yet — tune your sticks, then save them here.</li>
        )}
      </ul>
    </Panel>
  );
}
