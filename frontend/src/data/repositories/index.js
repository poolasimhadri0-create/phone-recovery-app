import { prodAuthRepository } from './authRepository';
import { prodDeviceRepository } from './deviceRepository';
import { prodAssistantRepository } from './assistantRepository';
import { prodSecurityRepository } from './securityRepository';

export function getAuthRepository() {
  return prodAuthRepository;
}

export function getDeviceRepository() {
  return prodDeviceRepository;
}

export function getAssistantRepository() {
  return prodAssistantRepository;
}

export function getSecurityRepository() {
  return prodSecurityRepository;
}
