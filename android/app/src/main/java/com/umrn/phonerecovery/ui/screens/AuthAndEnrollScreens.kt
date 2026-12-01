package com.umrn.phonerecovery.ui.screens

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.umrn.phonerecovery.service.LocationCaptureHelper
import com.umrn.phonerecovery.ui.viewmodel.UmrnUiState

@Composable
fun AuthScreen(
    state: UmrnUiState,
    onRequestOtp: (String, Activity?) -> Unit,
    onVerifyOtp: (String) -> Unit,
    onResetOtp: () -> Unit,
    onRecoverWithCode: (String, String) -> Unit
) {
    val activity = LocalContext.current as? Activity
    var phoneInput by remember { mutableStateOf("+91") }
    var otpInput by remember { mutableStateOf("") }
    var recoveryCodeInput by remember { mutableStateOf("") }
    var recoveryMode by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Text("PHONE RECOVERY UMRN", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text("Secure smartphone protection & recovery", style = MaterialTheme.typography.bodyMedium)

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(
                selected = !recoveryMode,
                onClick = { recoveryMode = false },
                label = { Text("OTP Login") }
            )
            FilterChip(
                selected = recoveryMode,
                onClick = { recoveryMode = true },
                label = { Text("Lost Phone Recovery") }
            )
        }

        OutlinedTextField(
            value = phoneInput,
            onValueChange = { phoneInput = it },
            label = { Text("Mobile Number (E.164, e.g. +919000495107)") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true
        )

        if (recoveryMode) {
            OutlinedTextField(
                value = recoveryCodeInput,
                onValueChange = { recoveryCodeInput = it },
                label = { Text("Single-Use Backup Recovery Code") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true
            )
            Button(
                onClick = { onRecoverWithCode(phoneInput, recoveryCodeInput) },
                enabled = !state.loading,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Verify & Recover Account")
            }
        } else if (state.otpChallengeId == null) {
            Button(
                onClick = { onRequestOtp(phoneInput, activity) },
                enabled = !state.loading,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Send OTP")
            }
        } else {
            state.devOtpHint?.let { code ->
                Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                    Text(
                        text = "Dev OTP: $code",
                        modifier = Modifier.padding(12.dp),
                        fontWeight = FontWeight.Bold
                    )
                }
            }
            OutlinedTextField(
                value = otpInput,
                onValueChange = { otpInput = it },
                label = { Text("6-Digit OTP") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true
            )
            Button(
                onClick = { onVerifyOtp(otpInput) },
                enabled = !state.loading && otpInput.length == 6,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Verify OTP & Sign In")
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = { onRequestOtp(phoneInput, activity) },
                    enabled = !state.loading,
                    modifier = Modifier.weight(1f)
                ) {
                    Text("Resend OTP")
                }
                OutlinedButton(
                    onClick = {
                        otpInput = ""
                        onResetOtp()
                    },
                    enabled = !state.loading,
                    modifier = Modifier.weight(1f)
                ) {
                    Text("Change Number")
                }
            }
        }

        state.error?.let {
            Text(it, color = MaterialTheme.colorScheme.error)
        }
        state.statusMessage?.let {
            Text(it, color = MaterialTheme.colorScheme.primary)
        }
    }
}

@Composable
fun EnrollScreen(
    state: UmrnUiState,
    onEnroll: (String, Boolean, Boolean) -> Unit
) {
    val context = LocalContext.current
    var deviceName by remember { mutableStateOf("${Build.MANUFACTURER} ${Build.MODEL}") }
    var locationGranted by remember { mutableStateOf(LocationCaptureHelper.hasLocationPermission(context)) }
    var bgGranted by remember { mutableStateOf(false) }
    var notifGranted by remember { mutableStateOf(Build.VERSION.SDK_INT < 33) }

    val fgLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { perms ->
        locationGranted = perms[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            perms[Manifest.permission.ACCESS_COARSE_LOCATION] == true
    }

    val bgLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        bgGranted = granted
    }

    val notifLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        notifGranted = granted
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("Enroll Smartphone (Zero-IMEI)", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text("UMRN uses Android Keystore ECDSA keys and never asks for your IMEI.")

        OutlinedTextField(
            value = deviceName,
            onValueChange = { deviceName = it },
            label = { Text("Device Name") },
            modifier = Modifier.fillMaxWidth()
        )

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("1. Foreground Location: ${if (locationGranted) "Granted" else "Required"}", fontWeight = FontWeight.SemiBold)
                Button(onClick = {
                    fgLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                }) { Text("Allow Location") }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && locationGranted) {
                    Text("2. Background Location (for lock-screen recovery): ${if (bgGranted) "Granted" else "Allow all the time"}")
                    Button(onClick = { bgLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION) }) {
                        Text("Allow Background Location")
                    }
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    Text("3. Notifications: ${if (notifGranted) "Granted" else "Recommended"}")
                    Button(onClick = { notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) }) {
                        Text("Allow Notifications")
                    }
                }

                Text("4. Battery Optimization (Important for OPPO / ColorOS lock screen):", style = MaterialTheme.typography.bodySmall)
                OutlinedButton(onClick = {
                    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", context.packageName, null)
                    }
                    context.startActivity(intent)
                }) {
                    Text("Open App Battery Settings")
                }
            }
        }

        Button(
            onClick = { onEnroll(deviceName, locationGranted, notifGranted) },
            enabled = !state.loading,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Complete Device Enrollment")
        }

        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}
