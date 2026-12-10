import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { UserPlus, UserX, UserCheck, Mail, MessageSquare, Copy, KeyRound, Printer, Phone } from 'lucide-react';

const AdminCaregiversPage = () => {
    const { isSuperAdmin } = useAuth();
    const [caregivers, setCaregivers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showInactive, setShowInactive] = useState(false);

    // State for new caregiver form
    const [newEmail, setNewEmail] = useState('');
    const [newFirstName, setNewFirstName] = useState('');
    const [newLastName, setNewLastName] = useState('');
    const [newPhone, setNewPhone] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [newRate, setNewRate] = useState('');
    const [rates, setRates] = useState({});
    const [rateDrafts, setRateDrafts] = useState({});
    const [savingRateId, setSavingRateId] = useState(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [sendingSMS, setSendingSMS] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');
    const [successMsg, setSuccessMsg] = useState('');

    // State for email generation dialog
    const [draftEmailInfo, setDraftEmailInfo] = useState(null);

    // State for Invite Modal
    const [inviteModalOpen, setInviteModalOpen] = useState(false);
    const [inviteCaregiver, setInviteCaregiver] = useState(null);
    const [inviteEmail, setInviteEmail] = useState('');
    const [invitePhone, setInvitePhone] = useState('');
    const [isInviting, setIsInviting] = useState(false);

    // Additional Invite/Update Modal State
    const [sendInvite, setSendInvite] = useState(false);
    const [resetPassword, setResetPassword] = useState(false);
    const [inviteMethod, setInviteMethod] = useState('email');

    const fetchCaregivers = async () => {
        setLoading(true);
        let caregiversQuery = supabase
            .from('users')
            .select('id, full_name, first_name, last_name, email, phone, status, role, acknowledged_responsibilities, payroll_enabled, avatar_url, sms_enabled, sms_only_mentions, sms_shift_reminders')
            .eq('is_caregiver', true)
            .order('created_at', { ascending: false });
        if (!isSuperAdmin) caregiversQuery = caregiversQuery.eq('is_test_account', false);
        const { data, error } = await caregiversQuery;

        if (data) setCaregivers(data);
        const { data: rateRows, error: rateError } = await supabase
            .from('caregiver_pay_rates').select('user_id, hourly_rate');
        if (rateError) console.error("Error fetching pay rates:", rateError);
        const rateMap = {};
        (rateRows || []).forEach(x => { rateMap[x.user_id] = Number(x.hourly_rate); });
        setRates(rateMap);
        setRateDrafts({});
        if (error) console.error("Error fetching caregivers:", error);

        setLoading(false);
    };

    useEffect(() => {
        fetchCaregivers();
    }, [isSuperAdmin]);

    const generateRandomPassword = () => {
        const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*";
        let pwd = "";
        for (let i = 0; i < 12; i++) {
            pwd += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        setNewPassword(pwd);
    };

    const generateMessage = (email, password) => {
        const authUrl = `${window.location.origin}/auth`;
        return `Hello,\n\nYou have been invited to join the caregiver scheduling team on Agnes Care Team (ACT).\n\nAn administrator has created an account for you. Your initial credentials are:\nEmail: ${email}\nTemporary Password: ${password}\n\nPlease use the link below to log in. You will be asked to set your own password and add your phone number, and then to review and acknowledge our team documents.\n\nLogin here: ${authUrl}\n\nThank you!`;
    };

    const savePayRate = async (userId, rateValue) => {
        const { data: { user: me } } = await supabase.auth.getUser();
        return supabase.from('caregiver_pay_rates').upsert(
            { user_id: userId, hourly_rate: rateValue, updated_at: new Date().toISOString(), updated_by: me?.id ?? null },
            { onConflict: 'user_id' }
        );
    };

    const handleSaveRate = async (userId) => {
        const value = Number(rateDrafts[userId]);
        if (!(value > 0)) {
            alert('Please enter an hourly rate greater than $0.');
            return;
        }
        setSavingRateId(userId);
        const { error } = await savePayRate(userId, value);
        setSavingRateId(null);
        if (error) {
            alert('Error saving hourly rate: ' + error.message);
            return;
        }
        fetchCaregivers();
    };

    const handleCreateUser = async (e) => {
        e.preventDefault();

        const isEmailValid = newEmail && newEmail.includes('@');
        const isPhoneProvided = newPhone && newPhone.trim().length > 0;

        let targetEmail = newEmail;

        if (!isEmailValid && isPhoneProvided) {
            // If they provided a phone but no email, generate a dummy login email
            targetEmail = `${newPhone.replace(/\D/g, '')}@act.login`;
        } else if (!isEmailValid && !isPhoneProvided) {
            // Generate a dummy email for manual uninvited profiles
            targetEmail = `manual_${Date.now()}@act.login`;
        }

        if (!newFirstName.trim()) {
            setErrorMsg("Please provide a first name.");
            return;
        }
        if (!newLastName.trim()) {
            setErrorMsg("Please provide a last name.");
            return;
        }

        const rateValue = Number(newRate);
        if (!newRate || !(rateValue > 0)) {
            setErrorMsg("Please provide an hourly rate greater than $0.");
            return;
        }

        const passwordToUse = newPassword || 'Agnes2026'; // Default if empty

        setIsSubmitting(true);
        setErrorMsg('');
        setSuccessMsg('');

        try {
            // Refresh the session to ensure the JWT is valid before calling the edge function
            await supabase.auth.refreshSession();

            // Invoke the edge function using the standard authenticated client
            const { data, error: invokeError } = await supabase.functions.invoke('create-caregiver', {
                body: { email: targetEmail, firstName: newFirstName.trim(), lastName: newLastName.trim(), password: passwordToUse }
            });

            if (data?.error) throw new Error(data.error);
            if (invokeError) throw invokeError;

            let rateWarning = '';
            const newUserId = data?.user?.id;
            if (newUserId) {
                const { error: rateSaveError } = await savePayRate(newUserId, rateValue);
                if (rateSaveError) rateWarning = `Account created, but the hourly rate could not be saved (${rateSaveError.message}). Please set it from the team list below. Until then payroll uses $30/hr.`;
            } else {
                rateWarning = 'Account created, but the hourly rate could not be saved. Please set it from the team list below. Until then payroll uses $30/hr.';
            }

            setSuccessMsg(`Success! Caregiver created.`);

            if (isEmailValid || isPhoneProvided) {
                // Show the email draft dialog instead of auto-opening mailto
                setDraftEmailInfo({
                    email: targetEmail,
                    password: passwordToUse,
                    phone: newPhone
                });
            } else {
                // For fully manual accounts, just show success Message, clear form
                setSuccessMsg(`Success! Manual profile created. You can invite them later from the team list.`);
            }

            if (rateWarning) setErrorMsg(rateWarning);
            setNewEmail('');
            setNewFirstName('');
            setNewLastName('');
            setNewPhone('');
            setNewPassword('');
            setNewRate('');
            fetchCaregivers();

        } catch (error) {
            const msg = error?.message || JSON.stringify(error);
            setErrorMsg(`An error occurred while creating the account: ${msg}`);
            console.error('Full error creating caregiver:', error);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleInviteSubmit = async (e) => {
        e.preventDefault();
        setIsInviting(true);
        setErrorMsg('');

        const isEmailValid = inviteEmail && inviteEmail.includes('@');
        const isPhoneProvided = invitePhone && invitePhone.trim().length > 0;

        if (!isEmailValid && !isPhoneProvided) {
            setErrorMsg("Please provide a valid email or phone number.");
            setIsInviting(false);
            return;
        }

        const payload = {
            userId: inviteCaregiver.id,
            email: isEmailValid ? inviteEmail : null,
            phone: isPhoneProvided ? invitePhone : null,
        };

        if (sendInvite && resetPassword) {
            payload.password = 'Agnes2026';
        }

        try {
            const { data, error: invokeError } = await supabase.functions.invoke('update-user-contact', {
                body: payload
            });

            if (invokeError) throw invokeError;
            if (data?.error) throw new Error(data.error);

            setSuccessMsg(`Success! Caregiver contact info updated.`);
            setInviteModalOpen(false);
            setInviteCaregiver(null);
            fetchCaregivers();

            if (sendInvite) {
                const draftInfo = {
                    email: isEmailValid ? inviteEmail : (inviteCaregiver.email || `${invitePhone.replace(/\\D/g, '')}@act.login`),
                    password: resetPassword ? 'Agnes2026' : 'unchanged',
                    phone: isPhoneProvided ? invitePhone : inviteCaregiver.phone
                };

                if (inviteMethod === 'sms') {
                    // Automatically send SMS
                    let targetPhone = draftInfo.phone;
                    if (!targetPhone) {
                        alert("No phone number provided for SMS invite.");
                    } else {
                        let formattedPhone = targetPhone.replace(/\\D/g, '');
                        if (formattedPhone.length === 10) formattedPhone = `+1${formattedPhone}`;
                        else if (formattedPhone.length === 11 && formattedPhone.startsWith('1')) formattedPhone = `+${formattedPhone}`;

                        const body = generateMessage(draftInfo.email, draftInfo.password);
                        setSendingSMS(true);
                        try {
                            const { data: smsData, error: smsError } = await supabase.functions.invoke('send-sms', {
                                body: { to: formattedPhone, messageBody: body }
                            });
                            if (smsError) throw smsError;
                            if (smsData?.error) throw new Error(smsData.error);
                            alert('SMS invitation sent successfully via Twilio!');
                        } catch (err) {
                            alert('Failed to send SMS: ' + err.message);
                        } finally {
                            setSendingSMS(false);
                        }
                    }
                } else {
                    // Email chosen
                    setDraftEmailInfo(draftInfo);
                }
            }
        } catch (error) {
            setErrorMsg("Error updating caregiver info. Ensure the email is not already in use.");
            console.error(error);
        } finally {
            setIsInviting(false);
        }
    };

    const openInviteModal = (cg) => {
        setInviteCaregiver(cg);
        setInviteEmail(cg.email && !cg.email.endsWith('@act.login') ? cg.email : '');
        setInvitePhone(cg.phone || '');
        setSendInvite(false);
        setResetPassword(false);
        setInviteMethod('email');
        setInviteModalOpen(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const toggleStatus = async (id, currentStatus) => {
        const newStatus = currentStatus === 'active' ? 'inactive' : 'active';
        const action = newStatus === 'inactive' ? 'deactivate' : 'reactivate';

        if (!window.confirm(`Are you sure you want to ${action} this caregiver's account?`)) return;

        const { error } = await supabase
            .from('users')
            .update({
                status: newStatus,
                deactivated_at: newStatus === 'inactive' ? new Date().toISOString() : null
            })
            .eq('id', id);

        if (!error) {
            fetchCaregivers();
        } else {
            alert("Error updating caregiver status: " + error.message);
        }
    };

    const togglePayroll = async (id, currentPayrollStatus) => {
        const newPayrollStatus = !currentPayrollStatus;

        // Optimistically update UI (optional, but skipping here to stick to fetch logic)

        const { error } = await supabase
            .from('users')
            .update({ payroll_enabled: newPayrollStatus })
            .eq('id', id);

        if (!error) {
            fetchCaregivers();
        } else {
            alert("Error updating payroll status: " + error.message);
        }
    };

    const handleResetPassword = async (cg) => {
        const DEFAULT_PASSWORD = 'Agnes2026';
        const displayName = cg.first_name && cg.last_name ? `${cg.first_name} ${cg.last_name}` : (cg.full_name || cg.email);
        if (!window.confirm(`Reset ${displayName}'s password to the default (${DEFAULT_PASSWORD})?`)) return;

        const { data, error } = await supabase.functions.invoke('reset-password', {
            body: { userId: cg.id, password: DEFAULT_PASSWORD }
        });

        if (error || data?.error) {
            alert('Error resetting password: ' + (error?.message || data?.error));
        } else {
            const displayName = cg.first_name && cg.last_name ? `${cg.first_name} ${cg.last_name}` : (cg.full_name || cg.email);
            setSuccessMsg(`Password for ${displayName} reset to ${DEFAULT_PASSWORD} successfully.`);
            setTimeout(() => setSuccessMsg(''), 5000);
        }
    };

    // Email dispatch handlers
    const handleSendGmail = () => {
        if (!draftEmailInfo) return;
        const subject = encodeURIComponent("Invitation to join Agnes Care Team (ACT)");
        const body = encodeURIComponent(generateMessage(draftEmailInfo.email, draftEmailInfo.password));
        window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${draftEmailInfo.email !== draftEmailInfo.email.includes('@act.login') ? draftEmailInfo.email : ''}&su=${subject}&body=${body}`, '_blank');
        setDraftEmailInfo(null);
    };

    const handleSendHotmail = () => {
        if (!draftEmailInfo) return;
        const subject = encodeURIComponent("Invitation to join Agnes Care Team (ACT)");
        const body = encodeURIComponent(generateMessage(draftEmailInfo.email, draftEmailInfo.password));
        const to = draftEmailInfo.email.includes('@act.login') ? '' : draftEmailInfo.email;
        window.open(`https://outlook.live.com/mail/0/deeplink/compose?to=${to}&subject=${subject}&body=${body}`, '_blank');
        setDraftEmailInfo(null);
    };

    const handleSendSMS = async () => {
        if (!draftEmailInfo) return;

        let targetPhone = draftEmailInfo.phone || prompt("Enter caregiver's phone number (e.g. 555-123-4567):");
        if (!targetPhone) return;

        // ensure US country code
        let formattedPhone = targetPhone.replace(/\D/g, '');
        if (formattedPhone.length === 10) {
            formattedPhone = `+1${formattedPhone}`;
        } else if (formattedPhone.length === 11 && formattedPhone.startsWith('1')) {
            formattedPhone = `+${formattedPhone}`;
        }

        const body = generateMessage(draftEmailInfo.email, draftEmailInfo.password);

        setSendingSMS(true);
        try {
            const { data, error } = await supabase.functions.invoke('send-sms', {
                body: { to: formattedPhone, messageBody: body }
            });

            if (error) throw error;
            if (data?.error) throw new Error(data.error);

            alert('SMS invitation sent successfully via Twilio!');
            setDraftEmailInfo(null);
        } catch (err) {
            alert('Failed to send SMS: ' + err.message);
        } finally {
            setSendingSMS(false);
        }
    };

    const handleCopyToClipboard = async () => {
        if (!draftEmailInfo) return;
        const body = generateMessage(draftEmailInfo.email, draftEmailInfo.password);
        try {
            await navigator.clipboard.writeText(body);
            alert('Invite content copied to clipboard! You can now paste it into your preferred messaging app.');
            setDraftEmailInfo(null);
        } catch (err) {
            alert('Failed to copy to clipboard. Please try another option.');
        }
    };

    const handlePrintRoster = () => {
        // Filter out inactive users, then sort alphabetically by last name, then first name
        const activeCaregivers = caregivers.filter(cg => cg.status === 'active');
        const sorted = activeCaregivers.sort((a, b) => {
            const lastA = (a.last_name || a.full_name || '').toLowerCase();
            const lastB = (b.last_name || b.full_name || '').toLowerCase();
            if (lastA !== lastB) return lastA.localeCompare(lastB);
            const firstA = (a.first_name || '').toLowerCase();
            const firstB = (b.first_name || '').toLowerCase();
            return firstA.localeCompare(firstB);
        });

        const rows = sorted.map(cg => {
            const name = cg.first_name && cg.last_name
                ? `${cg.last_name}, ${cg.first_name}`
                : (cg.full_name || 'Unnamed');
            const phone = cg.phone || '—';
            return `<tr><td>${name}</td><td>${phone}</td></tr>`;
        }).join('');

        const printDate = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

        const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>ACT Phone Roster</title>
  <style>
    @page { size: letter portrait; margin: 0.75in; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 13pt; color: #000; }
    h1 { font-size: 18pt; margin: 0 0 4px 0; }
    .subtitle { font-size: 11pt; color: #555; margin: 0 0 20px 0; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 12pt; border-bottom: 2px solid #000; padding: 6px 8px; }
    td { padding: 6px 8px; font-size: 13pt; border-bottom: 1px solid #ccc; }
    tr:last-child td { border-bottom: none; }
  </style>
</head>
<body>
  <h1>ACT Phone Roster</h1>
  <p class="subtitle">Agnes Care Team &mdash; Printed ${printDate}</p>
  <table>
    <thead><tr><th>Name</th><th>Phone Number</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;

        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = 'none';
        document.body.appendChild(iframe);
        iframe.contentDocument.open();
        iframe.contentDocument.write(html);
        iframe.contentDocument.close();
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        setTimeout(() => document.body.removeChild(iframe), 1000);
    };

    const visibleCaregivers = caregivers
        .filter(cg => showInactive || cg.status === 'active')
        .sort((a, b) => {
            const firstA = (a.first_name || a.full_name || a.email || '').toLowerCase();
            const firstB = (b.first_name || b.full_name || b.email || '').toLowerCase();
            if (firstA !== firstB) return firstA.localeCompare(firstB);
            return (a.last_name || '').toLowerCase().localeCompare((b.last_name || '').toLowerCase());
        });

    return (
        <div style={{ paddingBottom: '2rem' }}>
            <h2 style={{ marginBottom: '1rem' }}>Manage Caregivers</h2>

            <div className="card">
                <h3 style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <UserPlus size={20} className="text-primary" />
                    Create Caregiver Account
                </h3>

                {errorMsg && (
                    <div style={{ backgroundColor: 'var(--danger-50)', color: 'var(--danger-600)', padding: '0.75rem', borderRadius: 'var(--radius-md)', marginBottom: '1rem', fontSize: '0.875rem' }}>
                        {errorMsg}
                    </div>
                )}

                {successMsg && (
                    <div style={{ backgroundColor: 'var(--success-50)', color: 'var(--success-700)', padding: '0.75rem', borderRadius: 'var(--radius-md)', marginBottom: '1rem', fontSize: '0.875rem' }}>
                        {successMsg}
                    </div>
                )}

                <p className="text-sm text-neutral-600" style={{ marginBottom: '1rem' }}>
                    Create an account for a new caregiver. You can provide an Email, a Phone number, or both. If no email is provided, a dummy login will be generated.
                </p>

                <form onSubmit={handleCreateUser} style={{ marginBottom: '1.5rem' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                        <div className="form-group">
                            <label className="form-label">First Name <span style={{ color: 'red' }}>*</span></label>
                            <input
                                type="text"
                                required
                                className="form-input"
                                placeholder="e.g. Jane"
                                value={newFirstName}
                                onChange={(e) => setNewFirstName(e.target.value)}
                            />
                        </div>
                        <div className="form-group">
                            <label className="form-label">Last Name <span style={{ color: 'red' }}>*</span></label>
                            <input
                                type="text"
                                required
                                className="form-input"
                                placeholder="e.g. Doe"
                                value={newLastName}
                                onChange={(e) => setNewLastName(e.target.value)}
                            />
                        </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                        <div className="form-group">
                            <label className="form-label">Email Address (Optional if Phone given)</label>
                            <input
                                type="email"
                                className="form-input"
                                placeholder="e.g. jane@example.com"
                                value={newEmail}
                                onChange={(e) => setNewEmail(e.target.value)}
                            />
                        </div>
                        <div className="form-group">
                            <label className="form-label">Phone Number (Optional if Email given)</label>
                            <input
                                type="tel"
                                className="form-input"
                                placeholder="e.g. (555) 123-4567"
                                value={newPhone}
                                onChange={(e) => setNewPhone(e.target.value)}
                            />
                        </div>
                    </div>
                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                        <label className="form-label">Hourly Rate ($) <span style={{ color: 'red' }}>*</span></label>
                        <input
                            type="number"
                            required
                            min="0.01"
                            step="0.01"
                            className="form-input"
                            placeholder="e.g. 30.00"
                            value={newRate}
                            onChange={(e) => setNewRate(e.target.value)}
                        />
                    </div>
                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                        <label className="form-label">Temporary Password</label>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <input
                                type="text"
                                className="form-input"
                                placeholder="Leave blank for default: Agnes2026"
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                style={{ flex: 1 }}
                            />
                            <button type="button" onClick={generateRandomPassword} className="btn btn-secondary">
                                Generate
                            </button>
                        </div>
                    </div>

                    <button type="submit" disabled={isSubmitting} className="btn btn-primary" style={{ width: '100%', display: 'flex', gap: '0.5rem', justifyContent: 'center' }}>
                        <UserPlus size={18} /> {isSubmitting ? 'Creating...' : 'Create Caregiver Account'}
                    </button>
                </form>

                {/* Invite Modal */}
                {inviteModalOpen && inviteCaregiver && (
                    <div style={{
                        marginTop: '1.5rem',
                        padding: '1.5rem',
                        backgroundColor: 'white',
                        border: '1px solid var(--neutral-200)',
                        borderRadius: 'var(--radius-lg)',
                        boxShadow: 'var(--shadow-md)'
                    }}>
                        <h4 style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <UserPlus size={18} /> Edit Contact Info for {inviteCaregiver.first_name}
                        </h4>
                        <form onSubmit={handleInviteSubmit}>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                                <div className="form-group">
                                    <label className="form-label">Email Address</label>
                                    <input
                                        type="email"
                                        className="form-input"
                                        placeholder="e.g. jane@example.com"
                                        value={inviteEmail}
                                        onChange={(e) => setInviteEmail(e.target.value)}
                                    />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">Phone Number</label>
                                    <input
                                        type="tel"
                                        className="form-input"
                                        placeholder="e.g. (555) 123-4567"
                                        value={invitePhone}
                                        onChange={(e) => setInvitePhone(e.target.value)}
                                    />
                                </div>
                            </div>

                            <div style={{ marginBottom: '1.5rem', padding: '1rem', backgroundColor: 'var(--neutral-50)', borderRadius: 'var(--radius-md)' }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 600, cursor: 'pointer', marginBottom: sendInvite ? '1rem' : 0 }}>
                                    <input
                                        type="checkbox"
                                        checked={sendInvite}
                                        onChange={(e) => setSendInvite(e.target.checked)}
                                        style={{ width: '1rem', height: '1rem' }}
                                    />
                                    Send updated invite to user?
                                </label>

                                {sendInvite && (
                                    <div style={{ paddingLeft: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                            <input
                                                type="checkbox"
                                                checked={resetPassword}
                                                onChange={(e) => setResetPassword(e.target.checked)}
                                            />
                                            Reset password to default (Agnes2026)?
                                        </label>

                                        <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.5rem' }}>
                                            <span style={{ fontWeight: 500, fontSize: '0.875rem' }}>Notify via:</span>
                                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer' }}>
                                                <input
                                                    type="radio"
                                                    name="inviteMethod"
                                                    value="email"
                                                    checked={inviteMethod === 'email'}
                                                    onChange={() => setInviteMethod('email')}
                                                />
                                                Email
                                            </label>
                                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer' }}>
                                                <input
                                                    type="radio"
                                                    name="inviteMethod"
                                                    value="sms"
                                                    checked={inviteMethod === 'sms'}
                                                    onChange={() => setInviteMethod('sms')}
                                                />
                                                SMS (Twilio)
                                            </label>
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div style={{ display: 'flex', gap: '1rem' }}>
                                <button type="submit" disabled={isInviting} className="btn btn-primary" style={{ flex: 1 }}>
                                    {isInviting ? 'Saving...' : sendInvite ? 'Save & Send Invite' : 'Save Contact Info'}
                                </button>
                                <button type="button" onClick={() => { setInviteModalOpen(false); setInviteCaregiver(null); }} className="btn btn-secondary">
                                    Cancel
                                </button>
                            </div>
                        </form>
                    </div>
                )}

                {/* Email/Text Draft Dialog */}
                {draftEmailInfo && (
                    <div style={{
                        marginTop: '1.5rem',
                        padding: '1.5rem',
                        backgroundColor: 'var(--primary-50)',
                        border: '1px solid var(--primary-200)',
                        borderRadius: 'var(--radius-lg)'
                    }}>
                        <h4 style={{ color: 'var(--primary-800)', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <Mail size={18} /> Send Welcome Invitation
                        </h4>
                        <p className="text-sm text-neutral-600" style={{ marginBottom: '1rem' }}>
                            Account successfully created! How would you like to send them their temporary login credentials?
                        </p>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                            <button onClick={handleSendGmail} className="btn btn-primary" style={{ backgroundColor: '#ea4335', color: 'white', border: 'none' }}>
                                Open in Gmail
                            </button>
                            <button onClick={handleSendHotmail} className="btn btn-primary" style={{ backgroundColor: '#0078d4', color: 'white', border: 'none' }}>
                                Open in Hotmail / Outlook
                            </button>
                            <button onClick={handleSendSMS} disabled={sendingSMS} className="btn btn-secondary" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', justifyContent: 'center' }}>
                                <MessageSquare size={16} /> {sendingSMS ? 'Sending SMS...' : 'Send via SMS Text'}
                            </button>
                            <button onClick={handleCopyToClipboard} className="btn btn-outline" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', justifyContent: 'center' }}>
                                <Copy size={16} /> Copy Text Only
                            </button>
                        </div>
                        <button
                            onClick={() => setDraftEmailInfo(null)}
                            style={{ marginTop: '1rem', width: '100%', padding: '0.5rem', backgroundColor: 'transparent', border: 'none', color: 'var(--neutral-500)', cursor: 'pointer', fontSize: '0.875rem' }}>
                            Skip for now
                        </button>
                    </div>
                )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '2rem', marginBottom: '1rem' }}>
                <h3 style={{ margin: 0 }}>Team Roster ({visibleCaregivers.length})</h3>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={showInactive}
                            onChange={(e) => setShowInactive(e.target.checked)}
                        />
                        Show deactivated
                    </label>
                    {caregivers.length > 0 && (
                        <button
                            onClick={handlePrintRoster}
                            className="btn btn-secondary"
                            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', padding: '0.4rem 0.9rem' }}
                            title="Print a phone roster"
                        >
                            <Printer size={16} /> Print Phone Roster
                        </button>
                    )}
                </div>
            </div>

            {loading ? (
                <p>Loading...</p>
            ) : visibleCaregivers.length === 0 ? (
                <div className="card" style={{ textAlign: 'center', padding: '2rem' }}>
                    <p className="text-neutral-muted">No caregivers have signed up yet.</p>
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {visibleCaregivers.map((cg) => (
                        <div key={cg.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1rem', margin: 0, opacity: cg.status === 'inactive' ? 0.6 : 1 }}>
                            <div style={{ flexGrow: 1 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <div style={{ width: 32, height: 32, borderRadius: '50%', backgroundColor: 'var(--neutral-100)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                                        {cg.avatar_url ? (
                                            <img src={cg.avatar_url} alt={cg.first_name || cg.full_name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                        ) : (
                                            <span style={{ fontWeight: 'bold', color: 'var(--neutral-500)', fontSize: '0.875rem' }}>
                                                {(cg.first_name || cg.full_name)?.charAt(0).toUpperCase() || '?'}
                                            </span>
                                        )}
                                    </div>
                                    <p style={{ fontWeight: 600 }}>{cg.first_name && cg.last_name ? `${cg.first_name} ${cg.last_name}` : (cg.full_name || 'Unnamed Caregiver')}</p>
                                    {cg.status === 'inactive' && (
                                        <span style={{ fontSize: '0.7rem', backgroundColor: 'var(--neutral-200)', color: 'var(--neutral-700)', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>Inactive</span>
                                    )}
                                </div>
                                <p className="text-sm text-neutral-muted">{cg.email}</p>
                                <p className="text-sm" style={{ margin: '2px 0 0', display: 'flex', alignItems: 'center', gap: '0.3rem', color: cg.phone ? 'var(--neutral-600)' : 'var(--neutral-400)' }}>
                                    <Phone size={12} />
                                    {cg.phone || <span style={{ fontStyle: 'italic' }}>No phone on file</span>}
                                </p>
                                <div style={{ marginTop: '0.75rem', borderTop: '1px dashed var(--neutral-200)', paddingTop: '0.75rem' }}>
                                    <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--neutral-600)', display: 'block', marginBottom: '0.4rem' }}>SMS Preferences</span>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem' }}>
                                            <span style={{ color: 'var(--neutral-500)' }}>SMS notifications:</span>
                                            <span style={{
                                                fontSize: '0.7rem',
                                                backgroundColor: cg.sms_enabled ? 'var(--success-50)' : 'var(--neutral-100)',
                                                color: cg.sms_enabled ? 'var(--success-700)' : 'var(--neutral-700)',
                                                padding: '0.1rem 0.4rem',
                                                borderRadius: '4px',
                                                border: `1px solid ${cg.sms_enabled ? 'var(--success-200)' : 'var(--neutral-200)'}`
                                            }}>
                                                {cg.sms_enabled ? 'Enabled' : 'Disabled'}
                                            </span>
                                        </div>
                                        {cg.sms_enabled && (
                                            <>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem' }}>
                                                    <span style={{ color: 'var(--neutral-500)' }}>Message type:</span>
                                                    <span style={{
                                                        fontSize: '0.7rem',
                                                        backgroundColor: 'var(--primary-50)',
                                                        color: 'var(--primary-700)',
                                                        padding: '0.1rem 0.4rem',
                                                        borderRadius: '4px',
                                                        border: '1px solid var(--primary-200)'
                                                    }}>
                                                        {cg.sms_only_mentions ? 'Mentions only' : 'All messages'}
                                                    </span>
                                                </div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem' }}>
                                                    <span style={{ color: 'var(--neutral-500)' }}>Shift reminders:</span>
                                                    <span style={{
                                                        fontSize: '0.7rem',
                                                        backgroundColor: cg.sms_shift_reminders ? 'var(--success-50)' : 'var(--neutral-100)',
                                                        color: cg.sms_shift_reminders ? 'var(--success-700)' : 'var(--neutral-700)',
                                                        padding: '0.1rem 0.4rem',
                                                        borderRadius: '4px',
                                                        border: `1px solid ${cg.sms_shift_reminders ? 'var(--success-200)' : 'var(--neutral-200)'}`
                                                    }}>
                                                        {cg.sms_shift_reminders ? 'Enabled' : 'Disabled'}
                                                    </span>
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </div>
                                <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem', flexWrap: 'wrap' }}>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem', backgroundColor: 'var(--neutral-50)', borderRadius: 'var(--radius-md)', flex: 1 }}>
                                        <div style={{ flex: 1 }}>
                                            <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--neutral-600)', display: 'block' }}>Manage Profile</span>
                                        </div>
                                        <button
                                            onClick={() => openInviteModal(cg)}
                                            className="btn"
                                            style={{
                                                padding: '0.2rem 0.5rem',
                                                fontSize: '0.75rem',
                                                backgroundColor: 'var(--primary-50)',
                                                color: 'var(--primary-700)',
                                                border: '1px solid var(--primary-200)',
                                                display: 'flex', alignItems: 'center', gap: '0.3rem'
                                            }}
                                        >
                                            <UserPlus size={13} /> Edit Contact Info
                                        </button>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem', backgroundColor: 'var(--neutral-50)', borderRadius: 'var(--radius-md)', flex: 1 }}>
                                        <div style={{ flex: 1 }}>
                                            <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--neutral-600)', display: 'block' }}>Account Access</span>
                                        </div>
                                        <button
                                            onClick={() => toggleStatus(cg.id, cg.status)}
                                            className="btn"
                                            style={{
                                                padding: '0.2rem 0.5rem',
                                                fontSize: '0.75rem',
                                                backgroundColor: cg.status === 'active' ? 'var(--warning-50)' : 'var(--success-50)',
                                                color: cg.status === 'active' ? 'var(--warning-700)' : 'var(--success-700)',
                                                border: `1px solid ${cg.status === 'active' ? 'var(--warning-200)' : 'var(--success-200)'}`
                                            }}
                                        >
                                            {cg.status === 'active' ? 'Deactivate' : 'Reactivate'}
                                        </button>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem', backgroundColor: 'var(--neutral-50)', borderRadius: 'var(--radius-md)', flex: 1 }}>
                                        <div style={{ flex: 1 }}>
                                            <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--neutral-600)', display: 'block' }}>Payroll Tracking</span>
                                        </div>
                                        <button
                                            onClick={() => togglePayroll(cg.id, cg.payroll_enabled)}
                                            style={{
                                                width: '40px',
                                                height: '24px',
                                                backgroundColor: cg.payroll_enabled ? 'var(--success-500)' : 'var(--neutral-300)',
                                                borderRadius: '12px',
                                                position: 'relative',
                                                cursor: 'pointer',
                                                transition: 'background-color 0.2s',
                                                border: 'none',
                                                padding: 0
                                            }}
                                            aria-label="Toggle Payroll"
                                        >
                                            <div style={{
                                                width: '20px',
                                                height: '20px',
                                                backgroundColor: 'white',
                                                borderRadius: '50%',
                                                position: 'absolute',
                                                top: '2px',
                                                left: cg.payroll_enabled ? '18px' : '2px',
                                                transition: 'left 0.2s',
                                                boxShadow: '0 1px 3px rgba(0,0,0,0.2)'
                                            }} />
                                        </button>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem', backgroundColor: 'var(--neutral-50)', borderRadius: 'var(--radius-md)', flex: 1 }}>
                                        <div style={{ flex: 1 }}>
                                            <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--neutral-600)', display: 'block' }}>Hourly Rate</span>
                                            <span style={{ fontSize: '0.7rem', color: 'var(--neutral-400)' }}>{rates[cg.id] ? `$${rates[cg.id].toFixed(2)}/hr` : 'Not set (payroll uses $30)'}</span>
                                        </div>
                                        <input
                                            type="number"
                                            min="0.01"
                                            step="0.01"
                                            className="form-input"
                                            placeholder="0.00"
                                            style={{ width: '80px', padding: '0.2rem 0.4rem', fontSize: '0.75rem' }}
                                            value={rateDrafts[cg.id] ?? ''}
                                            onChange={(e) => setRateDrafts(prev => ({ ...prev, [cg.id]: e.target.value }))}
                                        />
                                        <button
                                            onClick={() => handleSaveRate(cg.id)}
                                            disabled={savingRateId === cg.id}
                                            className="btn"
                                            style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', backgroundColor: 'var(--primary-50)', color: 'var(--primary-700)', border: '1px solid var(--primary-200)' }}
                                        >
                                            {savingRateId === cg.id ? 'Saving...' : 'Save'}
                                        </button>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem', backgroundColor: 'var(--neutral-50)', borderRadius: 'var(--radius-md)', flex: 1 }}>
                                        <div style={{ flex: 1 }}>
                                            <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--neutral-600)', display: 'block' }}>Password</span>
                                            <span style={{ fontSize: '0.7rem', color: 'var(--neutral-400)' }}>Default: Agnes2026</span>
                                        </div>
                                        <button
                                            onClick={() => handleResetPassword(cg)}
                                            className="btn"
                                            title="Reset to default password: Agnes2026"
                                            style={{
                                                padding: '0.2rem 0.5rem',
                                                fontSize: '0.75rem',
                                                backgroundColor: 'var(--primary-50)',
                                                color: 'var(--primary-700)',
                                                border: '1px solid var(--primary-200)',
                                                display: 'flex', alignItems: 'center', gap: '0.3rem'
                                            }}
                                        >
                                            <KeyRound size={13} /> Reset
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default AdminCaregiversPage;
