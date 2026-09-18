-- AC3 isolated proof fixture: place char 150032 on the mob field prt_fild05.
-- Isolated test DB only (test_p2b_isolated); production `ragnarok` is never touched.
UPDATE `char`
SET online = 0,
    last_map = 'prt_fild05', last_x = 145, last_y = 35,
    save_map = 'prt_fild05', save_x = 285, save_y = 221,
    hp = max_hp, sp = max_sp
WHERE char_id = 150032;

DELETE FROM persistent_agent_command
WHERE char_id = 150032 AND command_status IN ('QUEUED', 'ACCEPTED');

UPDATE persistent_agent_state
SET control_owner = 'OPENKORE',
    ownership_state = 'OPENKORE',
    runtime_state = 'INACTIVE',
    agent_enabled = 0,
    last_error_code = NULL,
    runtime_instance_id = NULL,
    task_type = NULL, task_id = NULL, task_phase = NULL,
    target_map = NULL, target_rules = NULL
WHERE char_id = 150032;

UPDATE persistent_agent_rollout_policy SET global_enabled = 1, emergency_disabled = 0 WHERE policy_id = 1;
INSERT IGNORE INTO persistent_agent_rollout_allowlist (account_id, char_id, course_key, enabled)
VALUES (2000032, 150032, 'eden_course_a_v1', 1);
