package com.umrn.phonerecovery.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.umrn.phonerecovery.data.model.DeviceDto
import com.umrn.phonerecovery.ui.viewmodel.UmrnUiState

@Composable
fun HomeTab(
    state: UmrnUiState,
    onLocateClick: () -> Unit,
    onEnrollClick: () -> Unit,
    onGenerateCodes: () -> Unit,
    onRefresh: () -> Unit
) {
    val onlineCount = state.devices.count { it.online }
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Lost Phone Recovery Code", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    val primaryCode = state.recoveryCodes.firstOrNull()
                    if (primaryCode != null) {
                        Text("Save/remember this ID to log in if your phone is lost:", style = MaterialTheme.typography.bodySmall)
                        Text(primaryCode, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.ExtraBold)
                        if (state.recoveryCodes.size > 1) {
                            Text("Backup codes: ${state.recoveryCodes.joinToString(", ")}", style = MaterialTheme.typography.labelSmall)
                        }
                    } else {
                        Text(
                            if (state.unusedRecoveryCodesCount > 0)
                                "You have ${state.unusedRecoveryCodesCount} active recovery code(s). Generate a new code if you didn't save it."
                            else
                                "Generate your single-use recovery code now so you can log in if your phone is lost.",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                    OutlinedButton(onClick = onGenerateCodes, enabled = !state.loading) {
                        Text(if (primaryCode != null || state.unusedRecoveryCodesCount > 0) "Generate New Code" else "Generate Recovery Code")
                    }
                }
            }
        }
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primary),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Account Protection Active", color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text("Registered: ${state.devices.size} • Online: $onlineCount • Offline: ${state.devices.size - onlineCount}", color = MaterialTheme.colorScheme.onPrimary)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = onLocateClick,
                            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.primary)
                        ) { Text("Locate My Phone") }
                        OutlinedButton(onClick = onEnrollClick) {
                            Text("Enroll Device", color = MaterialTheme.colorScheme.onPrimary)
                        }
                    }
                }
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Recent Security Events", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                TextButton(onClick = onRefresh) { Text("Refresh") }
            }
        }
        items(state.securityEvents.take(5)) { evt ->
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(evt.title, fontWeight = FontWeight.SemiBold)
                    evt.description?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    Text("${evt.severity.uppercase()} • ${evt.createdAt}", style = MaterialTheme.typography.labelSmall)
                }
            }
        }
    }
}

@Composable
fun DevicesTab(
    state: UmrnUiState,
    onSelectForRecover: (DeviceDto) -> Unit,
    onEnrollClick: () -> Unit
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("My Devices (${state.devices.size})", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Button(onClick = onEnrollClick) { Text("Add") }
            }
        }
        items(state.devices) { dev ->
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(dev.deviceName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text("ID: ${dev.deviceId}", style = MaterialTheme.typography.labelSmall)
                    Text("Status: ${if (dev.online) "Online" else "Offline"} • Lost Mode: ${if (dev.lostModeEnabled) "ON" else "OFF"}")
                    Button(onClick = { onSelectForRecover(dev) }, modifier = Modifier.fillMaxWidth()) {
                        Text("Locate & Manage")
                    }
                }
            }
        }
    }
}

@Composable
fun RecoverTab(
    state: UmrnUiState,
    onSelectDevice: (DeviceDto) -> Unit,
    onLocateNow: () -> Unit,
    onToggleLostMode: (Boolean) -> Unit
) {
    val context = LocalContext.current
    var showLostDialog by remember { mutableStateOf(false) }
    val selected = state.selectedDevice
    val loc = state.activeLocation

    Column(
        modifier = Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Recover Smartphone", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            state.devices.forEach { dev ->
                FilterChip(
                    selected = selected?.deviceId == dev.deviceId,
                    onClick = { onSelectDevice(dev) },
                    label = { Text(dev.deviceName) }
                )
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (loc?.latitude != null && loc.longitude != null) {
                    val isLive = loc.freshness == "LIVE"
                    Text(
                        text = if (isLive) "LIVE LOCATION" else "LAST-KNOWN LOCATION (${loc.freshness ?: "STALE"})",
                        fontWeight = FontWeight.Bold,
                        color = if (isLive) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error
                    )
                    Text("Coordinates: ${loc.latitude}, ${loc.longitude}")
                    Text("Accuracy: ${loc.accuracyMeters?.let { "±${it.toInt()} m" } ?: "Unknown"}")
                    Text("Captured: ${loc.deviceTimestamp ?: "Unknown"}")
                    Text("Source: ${loc.source ?: "GPS"}")

                    OutlinedButton(
                        onClick = {
                            val uri = Uri.parse("https://www.google.com/maps/dir/?api=1&destination=${loc.latitude},${loc.longitude}")
                            context.startActivity(Intent(Intent.ACTION_VIEW, uri))
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("Open Directions in Google Maps") }
                } else {
                    Text("Location Unavailable", fontWeight = FontWeight.Bold)
                    Text("No verified GPS coordinates recorded yet. Tap Locate My Phone to wake up the device via FCM.")
                }
            }
        }

        Button(onClick = onLocateNow, enabled = !state.loading && selected != null, modifier = Modifier.fillMaxWidth()) {
            Text("Locate My Phone")
        }

        if (selected != null) {
            OutlinedButton(
                onClick = { showLostDialog = true },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(if (selected.lostModeEnabled) "Cancel Lost Mode" else "Enable Lost Mode")
            }
        }

        state.statusMessage?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }

    if (showLostDialog && selected != null) {
        val nextEnable = !selected.lostModeEnabled
        AlertDialog(
            onDismissRequest = { showLostDialog = false },
            title = { Text(if (nextEnable) "Enable Lost Mode?" else "Cancel Lost Mode?") },
            text = { Text("Confirm updating Lost Mode protection for ${selected.deviceName}.") },
            confirmButton = {
                TextButton(onClick = {
                    showLostDialog = false
                    onToggleLostMode(nextEnable)
                }) { Text("Confirm") }
            },
            dismissButton = {
                TextButton(onClick = { showLostDialog = false }) { Text("Cancel") }
            }
        )
    }
}

@Composable
fun AssistantTab(state: UmrnUiState, onSend: (String) -> Unit) {
    var input by remember { mutableStateOf("") }
    Column(modifier = Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("AI Recovery Assistant", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(state.chatMessages) { msg ->
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(if (msg.role == "user") "You" else "UMRN AI", fontWeight = FontWeight.Bold)
                        Text(msg.content)
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                placeholder = { Text("Where is my lost phone?") },
                modifier = Modifier.weight(1f)
            )
            Button(onClick = {
                onSend(input)
                input = ""
            }, enabled = !state.loading) { Text("Send") }
        }
    }
}

@Composable
fun ProfileTab(
    state: UmrnUiState,
    onGenerateCodes: () -> Unit,
    onLogout: () -> Unit
) {
    Column(modifier = Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Profile & Recovery Codes", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text("Phone: ${state.phoneE164}")
        Text("This Device ID: ${state.enrolledDeviceId ?: "Not enrolled on this phone"}")

        Button(onClick = onGenerateCodes, enabled = !state.loading, modifier = Modifier.fillMaxWidth()) {
            Text("Generate Single-Use Recovery Codes")
        }

        if (state.recoveryCodes.isNotEmpty()) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text("Save these codes offline (shown once):", fontWeight = FontWeight.Bold)
                    state.recoveryCodes.forEach { Text(it) }
                }
            }
        }

        OutlinedButton(onClick = onLogout, modifier = Modifier.fillMaxWidth()) {
            Text("Logout")
        }
    }
}
